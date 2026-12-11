package controller

import (
	"math"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

// The operations assistant is a root-only dashboard agent. These endpoints
// give it compact, purpose-built views of models, prices, upstream changes and
// incidents so the browser never has to ship whole option maps to an LLM.

const (
	opsAssistantPricingTieredExpr      = "tiered_expr"
	opsAssistantPricingTask            = "task"
	opsAssistantPricingImageResolution = "image_resolution"
	opsAssistantPricingPerCall         = "per_call"
	opsAssistantPricingPerToken        = "per_token"
	opsAssistantPricingUnpriced        = "unpriced"

	// A ModelRatio of 1 charges $2 per million input tokens.
	opsAssistantUSDPerMillionPerRatio = 2.0

	opsAssistantModelOptionKey     = "ops_assistant_setting.model"
	opsAssistantMaxModelNameLength = 128

	opsAssistantCatalogDefaultLimit = 60
	opsAssistantCatalogMaxLimit     = 200

	opsAssistantIncidentDefaultHours  = 24
	opsAssistantIncidentMaxHours      = 168
	opsAssistantIncidentGroupLimit    = 20
	opsAssistantIncidentSampledGroups = 8
	opsAssistantIncidentSamplesEach   = 3
	opsAssistantIncidentTaskLimit     = 200
	opsAssistantIncidentTextLimit     = 300
)

// opsAssistantPriceBook is a snapshot of every per-model price map the
// assistant can read or edit.
type opsAssistantPriceBook struct {
	modelPrice      map[string]float64
	modelRatio      map[string]float64
	completionRatio map[string]float64
	imagePrice      map[string]ratio_setting.ImageResolutionPrice
	taskPrice       map[string]billing_setting.TaskBillingPriceConfig
}

func loadOpsAssistantPriceBook() opsAssistantPriceBook {
	return opsAssistantPriceBook{
		modelPrice:      ratio_setting.GetModelPriceCopy(),
		modelRatio:      ratio_setting.GetModelRatioCopy(),
		completionRatio: ratio_setting.GetCompletionRatioCopy(),
		imagePrice:      ratio_setting.GetImageResolutionPriceCopy(),
		taskPrice:       billing_setting.GetTaskBillingPricingCopy(),
	}
}

// opsAssistantPricing describes one model's configured prices in USD. Kind is
// the configuration that actually bills, following the relay precedence:
// tiered expression > task price > image resolution > fixed price > token ratio.
type opsAssistantPricing struct {
	Kind         string                                  `json:"kind"`
	PerCall      *float64                                `json:"per_call,omitempty"`
	InputPer1M   *float64                                `json:"input_per_1m,omitempty"`
	OutputPer1M  *float64                                `json:"output_per_1m,omitempty"`
	OutputLocked bool                                    `json:"output_locked,omitempty"`
	Image        *ratio_setting.ImageResolutionPrice     `json:"image,omitempty"`
	Task         *billing_setting.TaskBillingPriceConfig `json:"task,omitempty"`
}

// completion resolves the output/input ratio the relay would use for the model
// if this book were saved; locked ratios are hardcoded and cannot be edited.
func (book opsAssistantPriceBook) completion(modelName string) (ratio float64, locked bool) {
	info := ratio_setting.GetCompletionRatioInfo(modelName)
	if info.Locked {
		return info.Ratio, true
	}
	if configured, ok := book.completionRatio[ratio_setting.FormatMatchingModelName(modelName)]; ok {
		return configured, false
	}
	return info.Ratio, false
}

func (book opsAssistantPriceBook) describe(modelName string) opsAssistantPricing {
	key := ratio_setting.FormatMatchingModelName(modelName)
	pricing := opsAssistantPricing{Kind: opsAssistantPricingUnpriced}
	if ratio, ok := book.modelRatio[key]; ok {
		completionRatio, locked := book.completion(modelName)
		input := roundOpsAssistantPrice(ratio * opsAssistantUSDPerMillionPerRatio)
		output := roundOpsAssistantPrice(ratio * opsAssistantUSDPerMillionPerRatio * completionRatio)
		pricing.InputPer1M = &input
		pricing.OutputPer1M = &output
		pricing.OutputLocked = locked
		pricing.Kind = opsAssistantPricingPerToken
	}
	if price, ok := book.modelPrice[key]; ok {
		pricing.PerCall = &price
		pricing.Kind = opsAssistantPricingPerCall
	}
	if image, ok := book.imagePrice[key]; ok {
		pricing.Image = &image
		pricing.Kind = opsAssistantPricingImageResolution
	}
	if task, ok := book.taskPrice[modelName]; ok {
		pricing.Task = &task
		pricing.Kind = opsAssistantPricingTask
	}
	// A tiered mode without an expression still routes the model through
	// expression billing (and fails there), so it is never editable here.
	if billing_setting.GetBillingMode(modelName) == billing_setting.BillingModeTieredExpr {
		pricing.Kind = opsAssistantPricingTieredExpr
	}
	return pricing
}

// roundOpsAssistantPrice trims float noise (0.30000000000000004) from prices
// derived from ratios before they are shown to the administrator.
func roundOpsAssistantPrice(value float64) float64 {
	return math.Round(value*1e6) / 1e6
}

// opsAssistantModelMetaIndex resolves the metadata row that governs a model's
// listing status, using the same exact > prefix > suffix > contains precedence
// as the public pricing page.
type opsAssistantModelMetaIndex struct {
	exact    map[string]*model.Model
	prefix   []*model.Model
	suffix   []*model.Model
	contains []*model.Model
}

func loadOpsAssistantModelMetaIndex() (*opsAssistantModelMetaIndex, error) {
	var metas []*model.Model
	if err := model.DB.Find(&metas).Error; err != nil {
		return nil, err
	}
	index := &opsAssistantModelMetaIndex{exact: make(map[string]*model.Model, len(metas))}
	for _, meta := range metas {
		switch meta.NameRule {
		case model.NameRuleExact:
			index.exact[meta.ModelName] = meta
		case model.NameRulePrefix:
			index.prefix = append(index.prefix, meta)
		case model.NameRuleSuffix:
			index.suffix = append(index.suffix, meta)
		case model.NameRuleContains:
			index.contains = append(index.contains, meta)
		}
	}
	return index, nil
}

func (index *opsAssistantModelMetaIndex) lookup(modelName string) *model.Model {
	if meta, ok := index.exact[modelName]; ok {
		return meta
	}
	for _, meta := range index.prefix {
		if strings.HasPrefix(modelName, meta.ModelName) {
			return meta
		}
	}
	for _, meta := range index.suffix {
		if strings.HasSuffix(modelName, meta.ModelName) {
			return meta
		}
	}
	for _, meta := range index.contains {
		if strings.Contains(modelName, meta.ModelName) {
			return meta
		}
	}
	return nil
}

// listed reports whether the model is shown on the pricing page and in model
// lists. Models without metadata are listed by default.
func (index *opsAssistantModelMetaIndex) listed(modelName string) bool {
	meta := index.lookup(modelName)
	return meta == nil || meta.Status == 1
}

type opsAssistantChannelRef struct {
	ID     int    `json:"id"`
	Name   string `json:"name"`
	Status int    `json:"status"`
}

type opsAssistantModelItem struct {
	ModelName string                   `json:"model_name"`
	Listed    bool                     `json:"listed"`
	Callable  bool                     `json:"callable"`
	Channels  []opsAssistantChannelRef `json:"channels"`
	Groups    []string                 `json:"groups"`
	Pricing   opsAssistantPricing      `json:"pricing"`
}

// GetOpsAssistantModels returns the model catalog: listing status, serving
// channels and configured prices for every model known to channels or metadata.
func GetOpsAssistantModels(c *gin.Context) {
	keyword := strings.ToLower(strings.TrimSpace(c.Query("keyword")))
	listedFilter := strings.TrimSpace(c.Query("listed"))
	limit, _ := strconv.Atoi(c.Query("limit"))
	if limit <= 0 {
		limit = opsAssistantCatalogDefaultLimit
	}
	if limit > opsAssistantCatalogMaxLimit {
		limit = opsAssistantCatalogMaxLimit
	}

	metaIndex, err := loadOpsAssistantModelMetaIndex()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var channels []*model.Channel
	if err := model.DB.Select("id", "name", "status").Find(&channels).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	channelByID := make(map[int]*model.Channel, len(channels))
	for _, channel := range channels {
		channelByID[channel.Id] = channel
	}
	var abilities []model.Ability
	if err := model.DB.Find(&abilities).Error; err != nil {
		common.ApiError(c, err)
		return
	}

	type modelServing struct {
		channelIDs map[int]struct{}
		groups     map[string]struct{}
		callable   bool
	}
	servingByModel := make(map[string]*modelServing)
	for _, ability := range abilities {
		serving, ok := servingByModel[ability.Model]
		if !ok {
			serving = &modelServing{channelIDs: map[int]struct{}{}, groups: map[string]struct{}{}}
			servingByModel[ability.Model] = serving
		}
		serving.channelIDs[ability.ChannelId] = struct{}{}
		if ability.Enabled {
			serving.groups[ability.Group] = struct{}{}
			serving.callable = true
		}
	}
	for modelName := range metaIndex.exact {
		if _, ok := servingByModel[modelName]; !ok {
			servingByModel[modelName] = &modelServing{}
		}
	}

	names := make([]string, 0, len(servingByModel))
	for modelName := range servingByModel {
		if keyword != "" && !strings.Contains(strings.ToLower(modelName), keyword) {
			continue
		}
		listed := metaIndex.listed(modelName)
		if (listedFilter == "listed" && !listed) || (listedFilter == "hidden" && listed) {
			continue
		}
		names = append(names, modelName)
	}
	sort.Strings(names)
	total := len(names)
	if len(names) > limit {
		names = names[:limit]
	}

	priceBook := loadOpsAssistantPriceBook()
	items := make([]opsAssistantModelItem, 0, len(names))
	for _, modelName := range names {
		serving := servingByModel[modelName]
		item := opsAssistantModelItem{
			ModelName: modelName,
			Listed:    metaIndex.listed(modelName),
			Callable:  serving.callable,
			Channels:  make([]opsAssistantChannelRef, 0, len(serving.channelIDs)),
			Groups:    make([]string, 0, len(serving.groups)),
			Pricing:   priceBook.describe(modelName),
		}
		for channelID := range serving.channelIDs {
			channel, ok := channelByID[channelID]
			if !ok {
				continue
			}
			item.Channels = append(item.Channels, opsAssistantChannelRef{ID: channel.Id, Name: channel.Name, Status: channel.Status})
		}
		sort.Slice(item.Channels, func(i, j int) bool { return item.Channels[i].ID < item.Channels[j].ID })
		for group := range serving.groups {
			item.Groups = append(item.Groups, group)
		}
		sort.Strings(item.Groups)
		items = append(items, item)
	}

	common.ApiSuccess(c, gin.H{
		"total": total,
		"items": items,
	})
}

type opsAssistantUpstreamPending struct {
	ChannelID     int      `json:"channel_id"`
	ChannelName   string   `json:"channel_name"`
	AddModels     []string `json:"add_models"`
	RemoveModels  []string `json:"remove_models"`
	LastCheckTime int64    `json:"last_check_time"`
}

// GetOpsAssistantOverview returns the assistant configuration plus the
// upstream model changes waiting for review; the dashboard uses the pending
// counts for the launcher badge.
func GetOpsAssistantOverview(c *gin.Context) {
	var channels []*model.Channel
	if err := model.DB.
		Select("id", "name", "status", "settings").
		Where("status = ?", common.ChannelStatusEnabled).
		Order("id asc").
		Find(&channels).Error; err != nil {
		common.ApiError(c, err)
		return
	}

	pending := make([]opsAssistantUpstreamPending, 0)
	unchecked := make([]opsAssistantChannelRef, 0)
	pendingAddCount := 0
	pendingRemoveCount := 0
	for _, channel := range channels {
		settings := channel.GetOtherSettings()
		if !settings.UpstreamModelUpdateCheckEnabled {
			// Scheduled detection skips these channels, but a manual detection
			// may still have staged changes for them.
			unchecked = append(unchecked, opsAssistantChannelRef{ID: channel.Id, Name: channel.Name, Status: channel.Status})
		}
		addModels, removeModels := collectPendingApplyUpstreamModelChanges(settings)
		if len(addModels) == 0 && len(removeModels) == 0 {
			continue
		}
		pendingAddCount += len(addModels)
		pendingRemoveCount += len(removeModels)
		pending = append(pending, opsAssistantUpstreamPending{
			ChannelID:     channel.Id,
			ChannelName:   channel.Name,
			AddModels:     addModels,
			RemoveModels:  removeModels,
			LastCheckTime: settings.UpstreamModelUpdateLastCheckTime,
		})
	}

	common.ApiSuccess(c, gin.H{
		"model": operation_setting.GetOpsAssistantSetting().Model,
		"upstream": gin.H{
			"pending":              pending,
			"pending_add_count":    pendingAddCount,
			"pending_remove_count": pendingRemoveCount,
			"unchecked_channels":   unchecked,
		},
	})
}

type opsAssistantSettingsRequest struct {
	Model string `json:"model"`
}

// UpdateOpsAssistantSettings saves which chat model drives the assistant.
func UpdateOpsAssistantSettings(c *gin.Context) {
	var request opsAssistantSettingsRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiError(c, err)
		return
	}
	request.Model = strings.TrimSpace(request.Model)
	if len(request.Model) > opsAssistantMaxModelNameLength {
		common.ApiErrorMsg(c, "模型名称过长")
		return
	}
	if err := model.UpdateOption(opsAssistantModelOptionKey, request.Model); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "option.update", map[string]interface{}{
		"key": opsAssistantModelOptionKey,
	})
	common.ApiSuccess(c, gin.H{"model": request.Model})
}

type opsAssistantErrorGroup struct {
	ChannelID    int                           `json:"channel_id"`
	ChannelName  string                        `json:"channel_name"`
	ModelName    string                        `json:"model_name"`
	ErrorCount   int64                         `json:"error_count"`
	SuccessCount int64                         `json:"success_count"`
	Samples      []model.OpsAssistantLogSample `json:"samples,omitempty"`
}

type opsAssistantFailedTaskGroup struct {
	ChannelID   int    `json:"channel_id"`
	ChannelName string `json:"channel_name"`
	ModelName   string `json:"model_name"`
	Platform    string `json:"platform"`
	Count       int    `json:"count"`
	LastReason  string `json:"last_reason"`
	LastTime    int64  `json:"last_time"`
}

type opsAssistantDisabledChannel struct {
	ID           int    `json:"id"`
	Name         string `json:"name"`
	Status       int    `json:"status"`
	StatusReason string `json:"status_reason"`
	StatusTime   int64  `json:"status_time"`
}

// GetOpsAssistantIncidents summarizes what is failing right now: relay errors
// grouped by channel and model with sample messages, failed asynchronous
// tasks, and channels that are disabled.
func GetOpsAssistantIncidents(c *gin.Context) {
	hours, _ := strconv.Atoi(c.Query("hours"))
	if hours <= 0 {
		hours = opsAssistantIncidentDefaultHours
	}
	if hours > opsAssistantIncidentMaxHours {
		hours = opsAssistantIncidentMaxHours
	}
	startTimestamp := common.GetTimestamp() - int64(hours)*3600

	var channels []*model.Channel
	if err := model.DB.Select("id", "name", "status", "other_info").Find(&channels).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	channelNameByID := make(map[int]string, len(channels))
	disabledChannels := make([]opsAssistantDisabledChannel, 0)
	for _, channel := range channels {
		channelNameByID[channel.Id] = channel.Name
		if channel.Status == common.ChannelStatusEnabled {
			continue
		}
		info := channel.GetOtherInfo()
		reason, _ := info["status_reason"].(string)
		statusTime, _ := info["status_time"].(float64)
		disabledChannels = append(disabledChannels, opsAssistantDisabledChannel{
			ID:           channel.Id,
			Name:         channel.Name,
			Status:       channel.Status,
			StatusReason: truncateOpsAssistantText(reason),
			StatusTime:   int64(statusTime),
		})
	}

	errorCounts, err := model.GetOpsAssistantLogGroups(model.LogTypeError, startTimestamp, opsAssistantIncidentGroupLimit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	successCounts, err := model.GetOpsAssistantLogGroups(model.LogTypeConsume, startTimestamp, 0)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	type logKey struct {
		channelID int
		modelName string
	}
	successByKey := make(map[logKey]int64, len(successCounts))
	for _, group := range successCounts {
		successByKey[logKey{channelID: group.ChannelId, modelName: group.ModelName}] = group.Count
	}
	errorGroups := make([]opsAssistantErrorGroup, 0, len(errorCounts))
	for i, group := range errorCounts {
		errorGroup := opsAssistantErrorGroup{
			ChannelID:    group.ChannelId,
			ChannelName:  channelNameByID[group.ChannelId],
			ModelName:    group.ModelName,
			ErrorCount:   group.Count,
			SuccessCount: successByKey[logKey{channelID: group.ChannelId, modelName: group.ModelName}],
		}
		if i < opsAssistantIncidentSampledGroups {
			samples, err := model.GetOpsAssistantErrorSamples(group.ChannelId, group.ModelName, startTimestamp, opsAssistantIncidentSamplesEach)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			for j := range samples {
				samples[j].Content = truncateOpsAssistantText(samples[j].Content)
			}
			errorGroup.Samples = samples
		}
		errorGroups = append(errorGroups, errorGroup)
	}

	failedTasks, err := model.GetOpsAssistantFailedTasks(startTimestamp, opsAssistantIncidentTaskLimit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	type taskKey struct {
		channelID int
		modelName string
		platform  string
	}
	taskGroupIndex := make(map[taskKey]int)
	failedTaskGroups := make([]opsAssistantFailedTaskGroup, 0)
	for _, task := range failedTasks {
		key := taskKey{channelID: task.ChannelId, modelName: task.Properties.OriginModelName, platform: string(task.Platform)}
		index, ok := taskGroupIndex[key]
		if !ok {
			// Tasks arrive newest first, so the first one seen carries the
			// latest failure reason for its group.
			taskGroupIndex[key] = len(failedTaskGroups)
			failedTaskGroups = append(failedTaskGroups, opsAssistantFailedTaskGroup{
				ChannelID:   task.ChannelId,
				ChannelName: channelNameByID[task.ChannelId],
				ModelName:   task.Properties.OriginModelName,
				Platform:    string(task.Platform),
				Count:       1,
				LastReason:  truncateOpsAssistantText(task.FailReason),
				LastTime:    task.SubmitTime,
			})
			continue
		}
		failedTaskGroups[index].Count++
	}
	sort.SliceStable(failedTaskGroups, func(i, j int) bool { return failedTaskGroups[i].Count > failedTaskGroups[j].Count })
	taskTotal, err := model.CountOpsAssistantTasks(startTimestamp, "")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	taskFailed, err := model.CountOpsAssistantTasks(startTimestamp, model.TaskStatusFailure)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	common.ApiSuccess(c, gin.H{
		"hours":             hours,
		"error_log_enabled": constant.ErrorLogEnabled,
		"error_groups":      errorGroups,
		"task_total":        taskTotal,
		"task_failed":       taskFailed,
		"failed_tasks":      failedTaskGroups,
		"disabled_channels": disabledChannels,
	})
}

// truncateOpsAssistantText caps free-form upstream text (error bodies, disable
// reasons) so an incident summary stays small enough to hand to an LLM.
func truncateOpsAssistantText(text string) string {
	if len(text) <= opsAssistantIncidentTextLimit {
		return text
	}
	cut := opsAssistantIncidentTextLimit
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut] + "…"
}
