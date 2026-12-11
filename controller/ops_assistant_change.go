package controller

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
	"gorm.io/gorm"
)

// Every write the operations assistant can make goes through one request
// shape that is resolved twice: once to preview the exact before/after values
// for the administrator, and again when the administrator confirms. The LLM
// can only ask for a preview; applying is a separate dashboard call.

const (
	opsAssistantChangeModelListing   = "model_listing"
	opsAssistantChangeModelPrice     = "model_price"
	opsAssistantChangeUpstreamModels = "upstream_models"
	opsAssistantChangeUpstreamCheck  = "upstream_check"
	opsAssistantChangeChannelStatus  = "channel_status"

	opsAssistantListingList   = "list"
	opsAssistantListingHide   = "hide"
	opsAssistantListingRemove = "remove"

	opsAssistantMaxModelsPerChange = 50
	opsAssistantWarnedModelLimit   = 10
	// A price moving by more than this factor is usually a misplaced decimal.
	opsAssistantPriceJumpFactor = 10.0
)

var opsAssistantPricingKindLabels = map[string]string{
	opsAssistantPricingTieredExpr:      "阶梯表达式",
	opsAssistantPricingTask:            "任务价格（按秒/按次）",
	opsAssistantPricingImageResolution: "图片分辨率价格",
	opsAssistantPricingPerCall:         "按次固定价格",
	opsAssistantPricingPerToken:        "按 token 计费",
	opsAssistantPricingUnpriced:        "未定价",
}

type opsAssistantPriceEdit struct {
	PerCall        *float64           `json:"per_call,omitempty"`
	InputPer1M     *float64           `json:"input_per_1m,omitempty"`
	OutputPer1M    *float64           `json:"output_per_1m,omitempty"`
	Image1K        *float64           `json:"image_1k,omitempty"`
	Image2K        *float64           `json:"image_2k,omitempty"`
	Image4K        *float64           `json:"image_4k,omitempty"`
	TaskMode       string             `json:"task_mode,omitempty"`
	TaskDefault    *float64           `json:"task_default,omitempty"`
	TaskResolution map[string]float64 `json:"task_resolution,omitempty"`
}

type opsAssistantChangeRequest struct {
	Type string `json:"type"`

	// model_listing: Action is list, hide or remove. ChannelIDs optionally
	// scopes which channels a model is added to or removed from.
	ModelNames []string `json:"model_names,omitempty"`
	Action     string   `json:"action,omitempty"`
	ChannelIDs []int    `json:"channel_ids,omitempty"`

	// model_price
	ModelName string                 `json:"model_name,omitempty"`
	Price     *opsAssistantPriceEdit `json:"price,omitempty"`

	// upstream_models and channel_status target one channel.
	ChannelID    int      `json:"channel_id,omitempty"`
	AddModels    []string `json:"add_models,omitempty"`
	RemoveModels []string `json:"remove_models,omitempty"`
	IgnoreModels []string `json:"ignore_models,omitempty"`

	// upstream_check and channel_status
	Enabled *bool `json:"enabled,omitempty"`
}

// opsAssistantChangeItem is one before/after line on the confirmation card.
// Field is a stable code the dashboard localizes.
type opsAssistantChangeItem struct {
	Target string `json:"target"`
	Field  string `json:"field"`
	Before string `json:"before"`
	After  string `json:"after"`
}

type opsAssistantChangePlan struct {
	Type     string                   `json:"type"`
	Items    []opsAssistantChangeItem `json:"items"`
	Warnings []string                 `json:"warnings"`
}

type opsAssistantMetaStatus struct {
	modelName string
	metaID    int
	status    int
	// inherited is the rule row that governed the model before it gets its own
	// exact row; its display metadata is copied so the pricing page keeps the
	// vendor, icon and description.
	inherited *model.Model
}

type opsAssistantChannelModels struct {
	channel *model.Channel
	models  []string
}

type opsAssistantUpstreamSelection struct {
	channel      *model.Channel
	addModels    []string
	removeModels []string
	ignoreModels []string
}

type opsAssistantChannelStatus struct {
	channelID int
	status    int
}

// opsAssistantResolvedChange is a validated change: the plan shown to the
// administrator plus the exact writes that realize it.
type opsAssistantResolvedChange struct {
	plan                 opsAssistantChangePlan
	metaStatuses         []opsAssistantMetaStatus
	channelModels        []opsAssistantChannelModels
	options              map[string]string
	upstream             *opsAssistantUpstreamSelection
	upstreamCheck        []*model.Channel
	upstreamCheckEnabled bool
	channelStatus        *opsAssistantChannelStatus
}

// validateOpsAssistantModelName rejects names that cannot be stored safely:
// channels keep their models as a comma-joined list, and the metadata column
// holds at most 128 characters.
func validateOpsAssistantModelName(modelName string) error {
	if modelName == "" {
		return errors.New("模型名称不能为空")
	}
	if strings.Contains(modelName, ",") {
		return fmt.Errorf("模型名称不能包含逗号：%s", modelName)
	}
	if len(modelName) > opsAssistantMaxModelNameLength {
		return fmt.Errorf("模型名称过长：%s", modelName)
	}
	return nil
}

func resolveOpsAssistantChange(request opsAssistantChangeRequest) (*opsAssistantResolvedChange, error) {
	switch request.Type {
	case opsAssistantChangeModelListing:
		return resolveOpsAssistantListingChange(request)
	case opsAssistantChangeModelPrice:
		return resolveOpsAssistantPriceChange(request)
	case opsAssistantChangeUpstreamModels:
		return resolveOpsAssistantUpstreamModelsChange(request)
	case opsAssistantChangeUpstreamCheck:
		return resolveOpsAssistantUpstreamCheckChange(request)
	case opsAssistantChangeChannelStatus:
		return resolveOpsAssistantChannelStatusChange(request)
	default:
		return nil, errors.New("不支持的改动类型")
	}
}

// resolveOpsAssistantListingChange plans listing (show on the pricing page,
// optionally add to channels), hiding (stop showing; existing calls keep
// working) or removing (hide and take the model out of its channels so it can
// no longer be called).
func resolveOpsAssistantListingChange(request opsAssistantChangeRequest) (*opsAssistantResolvedChange, error) {
	modelNames := normalizeModelNames(request.ModelNames)
	if len(modelNames) == 0 {
		return nil, errors.New("请指定要操作的模型")
	}
	if len(modelNames) > opsAssistantMaxModelsPerChange {
		return nil, fmt.Errorf("一次最多操作 %d 个模型", opsAssistantMaxModelsPerChange)
	}
	action := request.Action
	if action != opsAssistantListingList && action != opsAssistantListingHide && action != opsAssistantListingRemove {
		return nil, errors.New("上下架动作无效")
	}

	metaIndex, err := loadOpsAssistantModelMetaIndex()
	if err != nil {
		return nil, err
	}
	var channels []*model.Channel
	if err := model.DB.Select(channelUpstreamModelUpdateSelectFields).Order("id asc").Find(&channels).Error; err != nil {
		return nil, err
	}
	scopedChannels := channels
	if len(request.ChannelIDs) > 0 {
		scopedChannels = make([]*model.Channel, 0, len(request.ChannelIDs))
		for _, channelID := range lo.Uniq(request.ChannelIDs) {
			index := slices.IndexFunc(channels, func(channel *model.Channel) bool { return channel.Id == channelID })
			if index < 0 {
				return nil, fmt.Errorf("渠道 %d 不存在", channelID)
			}
			scopedChannels = append(scopedChannels, channels[index])
		}
	}

	nextModels := make(map[int][]string, len(channels))
	for _, channel := range channels {
		nextModels[channel.Id] = normalizeModelNames(channel.GetModels())
	}
	changedChannelIDs := make(map[int]struct{})
	targetListed := action == opsAssistantListingList
	targetStatus := 0
	if targetListed {
		targetStatus = 1
	}

	resolved := &opsAssistantResolvedChange{plan: opsAssistantChangePlan{Type: request.Type}}
	uncallable := make([]string, 0)
	for _, modelName := range modelNames {
		if err := validateOpsAssistantModelName(modelName); err != nil {
			return nil, err
		}
		exactMeta := metaIndex.exact[modelName]
		served := slices.ContainsFunc(channels, func(channel *model.Channel) bool {
			return slices.Contains(nextModels[channel.Id], modelName)
		})
		addingToChannels := action == opsAssistantListingList && len(request.ChannelIDs) > 0
		if exactMeta == nil && !served && !addingToChannels {
			return nil, fmt.Errorf("模型 %s 不存在：没有任何渠道提供它，也没有模型信息", modelName)
		}

		if metaIndex.listed(modelName) != targetListed {
			metaStatus := opsAssistantMetaStatus{modelName: modelName, status: targetStatus}
			if exactMeta != nil {
				metaStatus.metaID = exactMeta.Id
			} else {
				metaStatus.inherited = metaIndex.lookup(modelName)
			}
			resolved.metaStatuses = append(resolved.metaStatuses, metaStatus)
			item := opsAssistantChangeItem{Target: modelName, Field: "listing", Before: "listed", After: "hidden"}
			if targetListed {
				item.Before, item.After = "hidden", "listed"
			}
			resolved.plan.Items = append(resolved.plan.Items, item)
		}

		for _, channel := range scopedChannels {
			hasModel := slices.Contains(nextModels[channel.Id], modelName)
			if action == opsAssistantListingRemove && hasModel {
				nextModels[channel.Id] = subtractModelNames(nextModels[channel.Id], []string{modelName})
				changedChannelIDs[channel.Id] = struct{}{}
				resolved.plan.Items = append(resolved.plan.Items, opsAssistantChangeItem{Target: modelName, Field: "channel_remove", Before: channel.Name})
			}
			if addingToChannels && !hasModel {
				nextModels[channel.Id] = append(nextModels[channel.Id], modelName)
				changedChannelIDs[channel.Id] = struct{}{}
				resolved.plan.Items = append(resolved.plan.Items, opsAssistantChangeItem{Target: modelName, Field: "channel_add", After: channel.Name})
			}
		}

		if targetListed {
			callable := slices.ContainsFunc(channels, func(channel *model.Channel) bool {
				return channel.Status == common.ChannelStatusEnabled && slices.Contains(nextModels[channel.Id], modelName)
			})
			if !callable {
				uncallable = append(uncallable, modelName)
			}
		}
	}
	if len(resolved.plan.Items) == 0 {
		return nil, errors.New("没有需要改动的内容：这些模型已经是目标状态")
	}
	for _, channel := range channels {
		if _, changed := changedChannelIDs[channel.Id]; changed {
			if len(nextModels[channel.Id]) == 0 {
				return nil, fmt.Errorf("渠道「%s」只提供这些模型，不能把它清空；请改为停用这个渠道", channel.Name)
			}
			resolved.channelModels = append(resolved.channelModels, opsAssistantChannelModels{channel: channel, models: nextModels[channel.Id]})
		}
	}

	switch action {
	case opsAssistantListingHide:
		resolved.plan.Warnings = append(resolved.plan.Warnings, "隐藏只是不再在价格页和模型列表里展示，已经在用这个模型的调用仍然能通；要让它彻底不能调用，请用「彻底下架」。")
	case opsAssistantListingRemove:
		resolved.plan.Warnings = append(resolved.plan.Warnings, "彻底下架会把模型从渠道里移除，之后所有调用（包括站外产品的调用）都会失败；恢复时需要重新加回渠道。")
	}
	if len(uncallable) > 0 {
		resolved.plan.Warnings = append(resolved.plan.Warnings, "这些模型没有任何启用中的渠道提供，上架后用户仍然调用不了："+strings.Join(uncallable, "、"))
	}
	return resolved, nil
}

// priceFields flattens the configured prices into field code -> USD value so a
// before/after pair can be diffed line by line.
func (pricing opsAssistantPricing) priceFields() map[string]float64 {
	fields := make(map[string]float64)
	if pricing.PerCall != nil {
		fields["per_call"] = *pricing.PerCall
	}
	if pricing.InputPer1M != nil {
		fields["input_per_1m"] = *pricing.InputPer1M
	}
	if pricing.OutputPer1M != nil {
		fields["output_per_1m"] = *pricing.OutputPer1M
	}
	if pricing.Image != nil {
		fields["image_1k"] = pricing.Image.OneK
		fields["image_2k"] = pricing.Image.TwoK
		fields["image_4k"] = pricing.Image.FourK
	}
	if pricing.Task != nil {
		if pricing.Task.DefaultPrice != nil {
			fields["task_default"] = *pricing.Task.DefaultPrice
		}
		for resolution, price := range pricing.Task.ResolutionPrices {
			fields["task_resolution:"+resolution] = price
		}
	}
	return fields
}

func validateOpsAssistantPrice(label string, value float64) error {
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
		return fmt.Errorf("%s必须是不小于 0 的数字", label)
	}
	if value > ratio_setting.MaxPricingValue {
		return fmt.Errorf("%s超出允许的最大值", label)
	}
	return nil
}

// resolveOpsAssistantPriceChange plans a price edit in USD. It edits only the
// price fields that were sent, inside whichever price maps they belong to, and
// refuses models billed by a tiered expression.
func resolveOpsAssistantPriceChange(request opsAssistantChangeRequest) (*opsAssistantResolvedChange, error) {
	modelName := strings.TrimSpace(request.ModelName)
	if modelName == "" {
		return nil, errors.New("请指定要改价的模型")
	}
	if err := validateOpsAssistantModelName(modelName); err != nil {
		return nil, err
	}
	if request.Price == nil {
		return nil, errors.New("没有给出要修改的价格")
	}
	edit := *request.Price
	book := loadOpsAssistantPriceBook()
	before := book.describe(modelName)
	if before.Kind == opsAssistantPricingTieredExpr {
		return nil, errors.New("该模型使用阶梯表达式计费，运营助手不能直接改，请到「系统设置 - 模型定价」里修改")
	}

	key := ratio_setting.FormatMatchingModelName(modelName)
	options := make(map[string]string)
	editedKinds := make([]string, 0, 4)
	warnings := make([]string, 0)

	if edit.PerCall != nil {
		if err := validateOpsAssistantPrice("按次价格", *edit.PerCall); err != nil {
			return nil, err
		}
		book.modelPrice[key] = *edit.PerCall
		value, err := common.Marshal(book.modelPrice)
		if err != nil {
			return nil, err
		}
		options["ModelPrice"] = string(value)
		editedKinds = append(editedKinds, opsAssistantPricingPerCall)
	}

	if edit.InputPer1M != nil || edit.OutputPer1M != nil {
		inputPrice := 0.0
		currentRatio, hasRatio := book.modelRatio[key]
		switch {
		case edit.InputPer1M != nil:
			inputPrice = *edit.InputPer1M
		case hasRatio:
			inputPrice = currentRatio * opsAssistantUSDPerMillionPerRatio
		default:
			return nil, errors.New("该模型还没有输入价格，请同时给出输入和输出价格")
		}
		if err := validateOpsAssistantPrice("输入价格", inputPrice); err != nil {
			return nil, err
		}
		if edit.InputPer1M != nil {
			book.modelRatio[key] = inputPrice / opsAssistantUSDPerMillionPerRatio
			value, err := common.Marshal(book.modelRatio)
			if err != nil {
				return nil, err
			}
			options["ModelRatio"] = string(value)
		}
		if edit.OutputPer1M != nil {
			if err := validateOpsAssistantPrice("输出价格", *edit.OutputPer1M); err != nil {
				return nil, err
			}
			if _, locked := book.completion(modelName); locked {
				return nil, errors.New("该模型的输出倍率由系统固定，不能单独修改输出价格")
			}
			if inputPrice <= 0 {
				return nil, errors.New("输入价格为 0 时无法设置输出价格")
			}
			book.completionRatio[key] = *edit.OutputPer1M / inputPrice
			value, err := common.Marshal(book.completionRatio)
			if err != nil {
				return nil, err
			}
			options["CompletionRatio"] = string(value)
		} else if before.OutputPer1M != nil {
			warnings = append(warnings, "输出价格是按倍率跟着输入价格走的，这次也会一起变化，请看下面的改前改后。")
		}
		editedKinds = append(editedKinds, opsAssistantPricingPerToken)
	}

	if edit.Image1K != nil || edit.Image2K != nil || edit.Image4K != nil {
		imagePrice, exists := book.imagePrice[key]
		if !exists && (edit.Image1K == nil || edit.Image2K == nil || edit.Image4K == nil) {
			return nil, errors.New("首次设置分辨率价格需要同时给出 1K、2K、4K 三档")
		}
		if edit.Image1K != nil {
			imagePrice.OneK = *edit.Image1K
		}
		if edit.Image2K != nil {
			imagePrice.TwoK = *edit.Image2K
		}
		if edit.Image4K != nil {
			imagePrice.FourK = *edit.Image4K
		}
		for _, price := range []float64{imagePrice.OneK, imagePrice.TwoK, imagePrice.FourK} {
			if err := validateOpsAssistantPrice("分辨率价格", price); err != nil {
				return nil, err
			}
		}
		book.imagePrice[key] = imagePrice
		value, err := common.Marshal(book.imagePrice)
		if err != nil {
			return nil, err
		}
		options["ImageResolutionPrice"] = string(value)
		editedKinds = append(editedKinds, opsAssistantPricingImageResolution)
	}

	if edit.TaskMode != "" || edit.TaskDefault != nil || len(edit.TaskResolution) > 0 {
		taskPrice := book.taskPrice[modelName]
		if edit.TaskMode != "" {
			if edit.TaskMode != billing_setting.BillingModePerRequest && edit.TaskMode != billing_setting.BillingModePerSecond {
				return nil, errors.New("任务计费方式只能是 per-second（按秒）或 per-request（按次）")
			}
			taskPrice.Mode = edit.TaskMode
		}
		if taskPrice.Mode == "" {
			return nil, errors.New("首次设置任务价格需要指定计费方式：per-second（按秒）或 per-request（按次）")
		}
		if edit.TaskDefault != nil {
			if err := validateOpsAssistantPrice("任务价格", *edit.TaskDefault); err != nil {
				return nil, err
			}
			defaultPrice := *edit.TaskDefault
			taskPrice.DefaultPrice = &defaultPrice
		}
		if len(edit.TaskResolution) > 0 {
			if len(taskPrice.ResolutionPrices) == 0 {
				warnings = append(warnings, "配置分辨率价格后，这个模型的请求必须带上已配置的分辨率，否则会直接报错。")
			}
			resolutionPrices := make(map[string]float64, len(taskPrice.ResolutionPrices)+len(edit.TaskResolution))
			for resolution, price := range taskPrice.ResolutionPrices {
				resolutionPrices[resolution] = price
			}
			for requested, price := range edit.TaskResolution {
				// The relay normalizes the request's resolution before its
				// exact lookup, so the saved key must be in the same form or
				// no request would ever match it.
				resolution := billing_setting.NormalizeTaskBillingResolutionForModel(modelName, requested)
				if resolution == "" {
					return nil, errors.New("分辨率不能为空")
				}
				if err := validateOpsAssistantPrice("任务分辨率价格", price); err != nil {
					return nil, err
				}
				resolutionPrices[resolution] = price
			}
			taskPrice.ResolutionPrices = resolutionPrices
		}
		if taskPrice.DefaultPrice == nil && len(taskPrice.ResolutionPrices) == 0 {
			return nil, errors.New("任务价格至少需要一个默认价格或分辨率价格")
		}
		book.taskPrice[modelName] = taskPrice
		value, err := common.Marshal(book.taskPrice)
		if err != nil {
			return nil, err
		}
		options["billing_setting."+billing_setting.TaskBillingPricingField] = string(value)
		editedKinds = append(editedKinds, opsAssistantPricingTask)
	}

	if len(options) == 0 {
		return nil, errors.New("没有给出要修改的价格")
	}

	after := book.describe(modelName)
	resolved := &opsAssistantResolvedChange{
		plan:    opsAssistantChangePlan{Type: request.Type},
		options: options,
	}
	if before.Task != nil && after.Task != nil && before.Task.Mode != after.Task.Mode {
		resolved.plan.Items = append(resolved.plan.Items, opsAssistantChangeItem{Target: modelName, Field: "task_mode", Before: before.Task.Mode, After: after.Task.Mode})
	}
	if before.Task == nil && after.Task != nil {
		resolved.plan.Items = append(resolved.plan.Items, opsAssistantChangeItem{Target: modelName, Field: "task_mode", After: after.Task.Mode})
	}
	beforeFields := before.priceFields()
	afterFields := after.priceFields()
	fieldNames := make([]string, 0, len(afterFields))
	for field := range afterFields {
		fieldNames = append(fieldNames, field)
	}
	sort.Strings(fieldNames)
	hasZero := false
	hasJump := false
	for _, field := range fieldNames {
		afterValue := afterFields[field]
		beforeValue, existed := beforeFields[field]
		if existed && beforeValue == afterValue {
			continue
		}
		item := opsAssistantChangeItem{Target: modelName, Field: field, After: strconv.FormatFloat(afterValue, 'f', -1, 64)}
		if existed {
			item.Before = strconv.FormatFloat(beforeValue, 'f', -1, 64)
			if beforeValue > 0 && afterValue > 0 && (afterValue/beforeValue > opsAssistantPriceJumpFactor || beforeValue/afterValue > opsAssistantPriceJumpFactor) {
				hasJump = true
			}
		}
		if afterValue == 0 {
			hasZero = true
		}
		resolved.plan.Items = append(resolved.plan.Items, item)
	}
	if len(resolved.plan.Items) == 0 {
		return nil, errors.New("没有需要改动的内容：价格已经是这个数了")
	}

	sharedKeyEdited := edit.PerCall != nil || edit.InputPer1M != nil || edit.OutputPer1M != nil ||
		edit.Image1K != nil || edit.Image2K != nil || edit.Image4K != nil
	if key != modelName && sharedKeyEdited {
		warnings = append(warnings, fmt.Sprintf("这个模型和同系列模型共用一个价格（%s），改了以后整个系列的价格都会变。", key))
	}
	if hasZero {
		warnings = append(warnings, "有价格被设成了 0，等于这一项免费。")
	}
	if hasJump {
		warnings = append(warnings, "有价格的变化超过 10 倍，请确认不是多打或少打了一个 0。")
	}
	if before.Kind != after.Kind && before.Kind != opsAssistantPricingUnpriced {
		warnings = append(warnings, fmt.Sprintf("计费方式会从「%s」变成「%s」。", opsAssistantPricingKindLabels[before.Kind], opsAssistantPricingKindLabels[after.Kind]))
	}
	for _, editedKind := range editedKinds {
		if editedKind != after.Kind {
			warnings = append(warnings, fmt.Sprintf("这个模型实际按「%s」计费，这次改的「%s」不会生效。", opsAssistantPricingKindLabels[after.Kind], opsAssistantPricingKindLabels[editedKind]))
		}
	}
	resolved.plan.Warnings = warnings
	return resolved, nil
}

// resolveOpsAssistantUpstreamModelsChange plans adopting detected upstream
// model changes on one channel. Only models the last detection staged for that
// channel can be added, removed or ignored.
func resolveOpsAssistantUpstreamModelsChange(request opsAssistantChangeRequest) (*opsAssistantResolvedChange, error) {
	if request.ChannelID <= 0 {
		return nil, errors.New("请指定渠道")
	}
	channel, err := model.GetChannelById(request.ChannelID, true)
	if err != nil {
		return nil, err
	}
	pendingAddModels, pendingRemoveModels := collectPendingApplyUpstreamModelChanges(channel.GetOtherSettings())
	selection := &opsAssistantUpstreamSelection{
		channel:      channel,
		addModels:    intersectModelNames(request.AddModels, pendingAddModels),
		ignoreModels: intersectModelNames(request.IgnoreModels, pendingAddModels),
	}
	selection.ignoreModels = subtractModelNames(selection.ignoreModels, selection.addModels)
	selection.removeModels = subtractModelNames(intersectModelNames(request.RemoveModels, pendingRemoveModels), selection.addModels)
	if len(selection.addModels) == 0 && len(selection.removeModels) == 0 && len(selection.ignoreModels) == 0 {
		return nil, errors.New("所选模型不在该渠道待处理的上游变更里，请先重新检测上游模型")
	}

	if len(applySelectedModelChanges(normalizeModelNames(channel.GetModels()), selection.addModels, selection.removeModels)) == 0 {
		return nil, fmt.Errorf("这样改完渠道「%s」就没有任何模型了；请改为停用这个渠道", channel.Name)
	}

	resolved := &opsAssistantResolvedChange{
		plan:     opsAssistantChangePlan{Type: request.Type},
		upstream: selection,
	}
	priceBook := loadOpsAssistantPriceBook()
	unpriced := make([]string, 0)
	for _, modelName := range selection.addModels {
		resolved.plan.Items = append(resolved.plan.Items, opsAssistantChangeItem{Target: channel.Name, Field: "channel_add", After: modelName})
		if priceBook.describe(modelName).Kind == opsAssistantPricingUnpriced && len(unpriced) < opsAssistantWarnedModelLimit {
			unpriced = append(unpriced, modelName)
		}
	}
	for _, modelName := range selection.removeModels {
		resolved.plan.Items = append(resolved.plan.Items, opsAssistantChangeItem{Target: channel.Name, Field: "channel_remove", Before: modelName})
	}
	for _, modelName := range selection.ignoreModels {
		resolved.plan.Items = append(resolved.plan.Items, opsAssistantChangeItem{Target: channel.Name, Field: "upstream_ignore", Before: modelName})
	}
	if len(unpriced) > 0 {
		resolved.plan.Warnings = append(resolved.plan.Warnings, "这些模型还没有定价，加进渠道后要先定价用户才能正常调用："+strings.Join(unpriced, "、"))
	}
	return resolved, nil
}

// resolveOpsAssistantUpstreamCheckChange plans switching scheduled upstream
// model detection on or off. Without channel IDs it targets every enabled
// channel that is not yet in the requested state.
func resolveOpsAssistantUpstreamCheckChange(request opsAssistantChangeRequest) (*opsAssistantResolvedChange, error) {
	enabled := request.Enabled == nil || *request.Enabled
	query := model.DB.Select(channelUpstreamModelUpdateSelectFields).Order("id asc")
	if len(request.ChannelIDs) > 0 {
		query = query.Where("id IN ?", request.ChannelIDs)
	} else {
		query = query.Where("status = ?", common.ChannelStatusEnabled)
	}
	var channels []*model.Channel
	if err := query.Find(&channels).Error; err != nil {
		return nil, err
	}
	for _, channelID := range request.ChannelIDs {
		if !slices.ContainsFunc(channels, func(channel *model.Channel) bool { return channel.Id == channelID }) {
			return nil, fmt.Errorf("渠道 %d 不存在", channelID)
		}
	}

	resolved := &opsAssistantResolvedChange{
		plan:                 opsAssistantChangePlan{Type: request.Type},
		upstreamCheckEnabled: enabled,
	}
	for _, channel := range channels {
		if channel.GetOtherSettings().UpstreamModelUpdateCheckEnabled == enabled {
			continue
		}
		resolved.upstreamCheck = append(resolved.upstreamCheck, channel)
		item := opsAssistantChangeItem{Target: channel.Name, Field: "upstream_check", Before: "off", After: "on"}
		if !enabled {
			item.Before, item.After = "on", "off"
		}
		resolved.plan.Items = append(resolved.plan.Items, item)
	}
	if len(resolved.plan.Items) == 0 {
		return nil, errors.New("没有需要改动的内容：这些渠道的上游检测已经是目标状态")
	}
	return resolved, nil
}

// resolveOpsAssistantChannelStatusChange plans manually enabling or disabling
// one single-key channel, and names the models that would be left without any
// enabled channel.
func resolveOpsAssistantChannelStatusChange(request opsAssistantChangeRequest) (*opsAssistantResolvedChange, error) {
	if request.ChannelID <= 0 || request.Enabled == nil {
		return nil, errors.New("请指定渠道以及要启用还是停用")
	}
	channel, err := model.GetChannelById(request.ChannelID, false)
	if err != nil {
		return nil, err
	}
	if channel.ChannelInfo.IsMultiKey {
		return nil, errors.New("多 Key 渠道的启用和停用请到渠道页面操作")
	}
	targetStatus := common.ChannelStatusManuallyDisabled
	if *request.Enabled {
		targetStatus = common.ChannelStatusEnabled
	}
	if channel.Status == targetStatus {
		return nil, errors.New("没有需要改动的内容：渠道已经是目标状态")
	}

	resolved := &opsAssistantResolvedChange{
		plan:          opsAssistantChangePlan{Type: request.Type},
		channelStatus: &opsAssistantChannelStatus{channelID: channel.Id, status: targetStatus},
	}
	resolved.plan.Items = append(resolved.plan.Items, opsAssistantChangeItem{
		Target: channel.Name,
		Field:  "channel_status",
		Before: strconv.Itoa(channel.Status),
		After:  strconv.Itoa(targetStatus),
	})
	if *request.Enabled {
		return resolved, nil
	}

	var servedElsewhere []string
	if err := model.DB.Model(&model.Ability{}).
		Where("channel_id <> ? AND enabled = ?", channel.Id, true).
		Distinct("model").
		Pluck("model", &servedElsewhere).Error; err != nil {
		return nil, err
	}
	orphaned := subtractModelNames(channel.GetModels(), servedElsewhere)
	if len(orphaned) > 0 {
		shown := orphaned
		if len(shown) > opsAssistantWarnedModelLimit {
			shown = shown[:opsAssistantWarnedModelLimit]
		}
		resolved.plan.Warnings = append(resolved.plan.Warnings, fmt.Sprintf("停用后有 %d 个模型将没有任何渠道可用：%s", len(orphaned), strings.Join(shown, "、")))
	}
	return resolved, nil
}

// apply performs the resolved writes and refreshes the caches that relay and
// the pricing page read from.
func (change *opsAssistantResolvedChange) apply() error {
	// Listing status, channel model lists and abilities must move together: a
	// half-applied removal would leave a model callable through stale
	// abilities with nothing left to retry.
	if len(change.metaStatuses) > 0 || len(change.channelModels) > 0 {
		// Vendor inference reads through the shared connection, so it is done
		// before the write transaction opens.
		inferredVendorIDs := make(map[string]int)
		for _, metaStatus := range change.metaStatuses {
			if metaStatus.metaID == 0 && metaStatus.inherited == nil {
				inferredVendorIDs[metaStatus.modelName] = model.DefaultVendorIDForModel(metaStatus.modelName)
			}
		}
		err := model.DB.Transaction(func(tx *gorm.DB) error {
			now := common.GetTimestamp()
			for _, metaStatus := range change.metaStatuses {
				if metaStatus.metaID > 0 {
					if err := tx.Model(&model.Model{}).Where("id = ?", metaStatus.metaID).Update("status", metaStatus.status).Error; err != nil {
						return err
					}
					continue
				}
				meta := model.Model{
					ModelName:   metaStatus.modelName,
					NameRule:    model.NameRuleExact,
					CreatedTime: now,
					UpdatedTime: now,
				}
				if metaStatus.inherited != nil {
					meta.ModelType = metaStatus.inherited.ModelType
					meta.Description = metaStatus.inherited.Description
					meta.Icon = metaStatus.inherited.Icon
					meta.Tags = metaStatus.inherited.Tags
					meta.VendorID = metaStatus.inherited.VendorID
					meta.Endpoints = metaStatus.inherited.Endpoints
				} else {
					meta.VendorID = inferredVendorIDs[metaStatus.modelName]
				}
				if err := tx.Create(&meta).Error; err != nil {
					return err
				}
				// Written separately because GORM applies the column default
				// (1) to a zero status on create.
				if err := tx.Model(&model.Model{}).Where("id = ?", meta.Id).Updates(map[string]interface{}{
					"status":        metaStatus.status,
					"sync_official": 1,
				}).Error; err != nil {
					return err
				}
			}
			for _, channelModels := range change.channelModels {
				channel := channelModels.channel
				channel.Models = strings.Join(channelModels.models, ",")
				if err := tx.Model(&model.Channel{}).Where("id = ?", channel.Id).Update("models", channel.Models).Error; err != nil {
					return err
				}
				if err := channel.UpdateAbilities(tx); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	if len(change.options) > 0 {
		if err := model.UpdateOptionsBulk(change.options); err != nil {
			return err
		}
	}
	if change.upstream != nil {
		if _, _, _, _, _, err := applyChannelUpstreamModelUpdates(
			change.upstream.channel,
			change.upstream.addModels,
			change.upstream.ignoreModels,
			change.upstream.removeModels,
		); err != nil {
			return err
		}
	}
	for _, channel := range change.upstreamCheck {
		settings := channel.GetOtherSettings()
		settings.UpstreamModelUpdateCheckEnabled = change.upstreamCheckEnabled
		if err := updateChannelUpstreamModelSettings(channel, settings, false); err != nil {
			return err
		}
	}
	if change.channelStatus != nil {
		if !model.UpdateChannelStatus(change.channelStatus.channelID, "", change.channelStatus.status, "运营助手手动操作") {
			return errors.New("渠道状态更新失败，请到渠道页面确认")
		}
	}

	refreshChannelRuntimeCache()
	model.RefreshPricing()
	return nil
}

func decodeOpsAssistantChange(c *gin.Context) (*opsAssistantResolvedChange, error) {
	var request opsAssistantChangeRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		return nil, err
	}
	return resolveOpsAssistantChange(request)
}

// PreviewOpsAssistantChange validates a proposed change and returns the exact
// before/after values without writing anything.
func PreviewOpsAssistantChange(c *gin.Context) {
	// A preview writes nothing, so it must not leave a fallback audit entry.
	markAuditLogged(c)
	change, err := decodeOpsAssistantChange(c)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, change.plan)
}

// ApplyOpsAssistantChange re-resolves the change against current data, applies
// it and records an audit log. It is called by the dashboard only after the
// administrator confirms the preview.
func ApplyOpsAssistantChange(c *gin.Context) {
	change, err := decodeOpsAssistantChange(c)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := change.apply(); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "ops_assistant.change", map[string]interface{}{
		"type":  change.plan.Type,
		"count": len(change.plan.Items),
		"items": change.plan.Items,
	})
	common.ApiSuccess(c, change.plan)
}
