package controller

import (
	"fmt"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// The model names avoid every vendor prefix with a hardcoded completion ratio
// so the tests exercise the configurable ratio maps.
const (
	opsAssistantTestChatModel  = "apimix-test-chat"
	opsAssistantTestImageModel = "apimix-test-image"
)

func setOpsAssistantTestPrices(t *testing.T, modelRatio, completionRatio, modelPrice, imagePrice string) {
	t.Helper()

	previousModelRatio := ratio_setting.ModelRatio2JSONString()
	previousCompletionRatio := ratio_setting.CompletionRatio2JSONString()
	previousModelPrice := ratio_setting.ModelPrice2JSONString()
	previousImagePrice := ratio_setting.ImageResolutionPrice2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousModelRatio))
		require.NoError(t, ratio_setting.UpdateCompletionRatioByJSONString(previousCompletionRatio))
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(previousModelPrice))
		require.NoError(t, ratio_setting.UpdateImageResolutionPriceByJSONString(previousImagePrice))
	})

	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(modelRatio))
	require.NoError(t, ratio_setting.UpdateCompletionRatioByJSONString(completionRatio))
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(modelPrice))
	require.NoError(t, ratio_setting.UpdateImageResolutionPriceByJSONString(imagePrice))
}

func opsAssistantTestPrice(value float64) *float64 {
	return &value
}

func TestOpsAssistantPriceChangeInputMovesOutputWithRatio(t *testing.T) {
	setOpsAssistantTestPrices(t,
		fmt.Sprintf(`{"%s":1.5}`, opsAssistantTestChatModel),
		fmt.Sprintf(`{"%s":4}`, opsAssistantTestChatModel),
		`{}`, `{}`,
	)

	change, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:      opsAssistantChangeModelPrice,
		ModelName: opsAssistantTestChatModel,
		Price:     &opsAssistantPriceEdit{InputPer1M: opsAssistantTestPrice(4)},
	})
	require.NoError(t, err)

	var savedRatios map[string]float64
	require.NoError(t, common.UnmarshalJsonStr(change.options["ModelRatio"], &savedRatios))
	assert.Equal(t, 2.0, savedRatios[opsAssistantTestChatModel])
	assert.NotContains(t, change.options, "CompletionRatio")
	assert.Equal(t, []opsAssistantChangeItem{
		{Target: opsAssistantTestChatModel, Field: "input_per_1m", Before: "3", After: "4"},
		{Target: opsAssistantTestChatModel, Field: "output_per_1m", Before: "12", After: "16"},
	}, change.plan.Items)
}

func TestOpsAssistantPriceChangeOutputOnlyKeepsInput(t *testing.T) {
	setOpsAssistantTestPrices(t,
		fmt.Sprintf(`{"%s":1.5}`, opsAssistantTestChatModel),
		fmt.Sprintf(`{"%s":4}`, opsAssistantTestChatModel),
		`{}`, `{}`,
	)

	change, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:      opsAssistantChangeModelPrice,
		ModelName: opsAssistantTestChatModel,
		Price:     &opsAssistantPriceEdit{OutputPer1M: opsAssistantTestPrice(9)},
	})
	require.NoError(t, err)

	var savedCompletionRatios map[string]float64
	require.NoError(t, common.UnmarshalJsonStr(change.options["CompletionRatio"], &savedCompletionRatios))
	assert.Equal(t, 3.0, savedCompletionRatios[opsAssistantTestChatModel])
	assert.NotContains(t, change.options, "ModelRatio")
	assert.Equal(t, []opsAssistantChangeItem{
		{Target: opsAssistantTestChatModel, Field: "output_per_1m", Before: "12", After: "9"},
	}, change.plan.Items)
}

func TestOpsAssistantPriceChangeRejectsInvalidRequests(t *testing.T) {
	setOpsAssistantTestPrices(t,
		fmt.Sprintf(`{"%s":1.5}`, opsAssistantTestChatModel),
		`{}`, `{}`, `{}`,
	)

	tests := []struct {
		name  string
		model string
		edit  opsAssistantPriceEdit
	}{
		{name: "negative price", model: opsAssistantTestChatModel, edit: opsAssistantPriceEdit{PerCall: opsAssistantTestPrice(-0.1)}},
		{name: "price above the pricing ceiling", model: opsAssistantTestChatModel, edit: opsAssistantPriceEdit{InputPer1M: opsAssistantTestPrice(ratio_setting.MaxPricingValue * 2)}},
		{name: "output without any input price", model: opsAssistantTestImageModel, edit: opsAssistantPriceEdit{OutputPer1M: opsAssistantTestPrice(5)}},
		{name: "first image price missing tiers", model: opsAssistantTestImageModel, edit: opsAssistantPriceEdit{Image1K: opsAssistantTestPrice(0.1)}},
		{name: "first task price without a mode", model: opsAssistantTestImageModel, edit: opsAssistantPriceEdit{TaskDefault: opsAssistantTestPrice(0.2)}},
		{name: "unchanged price", model: opsAssistantTestChatModel, edit: opsAssistantPriceEdit{InputPer1M: opsAssistantTestPrice(3)}},
		{name: "no price fields", model: opsAssistantTestChatModel, edit: opsAssistantPriceEdit{}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
				Type:      opsAssistantChangeModelPrice,
				ModelName: tt.model,
				Price:     &tt.edit,
			})
			require.Error(t, err)
		})
	}
}

func TestOpsAssistantPriceChangeWarnsWhenEditedPriceDoesNotBill(t *testing.T) {
	setOpsAssistantTestPrices(t,
		`{}`, `{}`,
		fmt.Sprintf(`{"%s":0.05}`, opsAssistantTestImageModel),
		fmt.Sprintf(`{"%s":{"1K":0.1,"2K":0.2,"4K":0.4}}`, opsAssistantTestImageModel),
	)

	change, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:      opsAssistantChangeModelPrice,
		ModelName: opsAssistantTestImageModel,
		Price:     &opsAssistantPriceEdit{PerCall: opsAssistantTestPrice(0.08)},
	})
	require.NoError(t, err)

	assert.Equal(t, []opsAssistantChangeItem{
		{Target: opsAssistantTestImageModel, Field: "per_call", Before: "0.05", After: "0.08"},
	}, change.plan.Items)
	require.Len(t, change.plan.Warnings, 1)
	assert.Contains(t, change.plan.Warnings[0], "不会生效")
}

func TestOpsAssistantPriceChangeStoresTaskResolutionInRelayForm(t *testing.T) {
	change, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:      opsAssistantChangeModelPrice,
		ModelName: "apimix-test-video",
		Price: &opsAssistantPriceEdit{
			TaskMode:       "per-second",
			TaskResolution: map[string]float64{"1080P": 0.5},
		},
	})
	require.NoError(t, err)

	var saved map[string]struct {
		Mode             string             `json:"mode"`
		ResolutionPrices map[string]float64 `json:"resolution_prices"`
	}
	require.NoError(t, common.UnmarshalJsonStr(change.options["billing_setting.task_billing_pricing"], &saved))
	assert.Equal(t, "per-second", saved["apimix-test-video"].Mode)
	assert.Equal(t, map[string]float64{"1080p": 0.5}, saved["apimix-test-video"].ResolutionPrices)
	assert.Equal(t, []opsAssistantChangeItem{
		{Target: "apimix-test-video", Field: "task_mode", After: "per-second"},
		{Target: "apimix-test-video", Field: "task_resolution:1080p", After: "0.5"},
	}, change.plan.Items)
}

func setupOpsAssistantChangeTestDB(t *testing.T) *gorm.DB {
	t.Helper()

	previousDB := model.DB
	previousMemoryCache := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.Model{}, &model.Vendor{}))
	model.DB = db

	t.Cleanup(func() {
		model.DB = previousDB
		common.MemoryCacheEnabled = previousMemoryCache
		model.InvalidatePricingCache()
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	return db
}

func TestOpsAssistantListingRemoveTakesModelOutOfChannels(t *testing.T) {
	db := setupOpsAssistantChangeTestDB(t)

	first := model.Channel{Id: 1, Name: "supplier-a", Status: common.ChannelStatusEnabled, Group: "default", Models: "apimix-test-chat,apimix-test-other"}
	second := model.Channel{Id: 2, Name: "supplier-b", Status: common.ChannelStatusEnabled, Group: "default", Models: "apimix-test-chat,apimix-test-second"}
	require.NoError(t, db.Create(&first).Error)
	require.NoError(t, db.Create(&second).Error)
	require.NoError(t, first.UpdateAbilities(nil))
	require.NoError(t, second.UpdateAbilities(nil))

	change, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:       opsAssistantChangeModelListing,
		ModelNames: []string{opsAssistantTestChatModel},
		Action:     opsAssistantListingRemove,
	})
	require.NoError(t, err)
	assert.Equal(t, []opsAssistantChangeItem{
		{Target: opsAssistantTestChatModel, Field: "listing", Before: "listed", After: "hidden"},
		{Target: opsAssistantTestChatModel, Field: "channel_remove", Before: "supplier-a"},
		{Target: opsAssistantTestChatModel, Field: "channel_remove", Before: "supplier-b"},
	}, change.plan.Items)

	require.NoError(t, change.apply())

	var remainingAbilities []model.Ability
	require.NoError(t, db.Order("channel_id asc").Find(&remainingAbilities).Error)
	require.Len(t, remainingAbilities, 2)
	assert.Equal(t, "apimix-test-other", remainingAbilities[0].Model)
	assert.Equal(t, "apimix-test-second", remainingAbilities[1].Model)

	var storedFirst, storedSecond model.Channel
	require.NoError(t, db.First(&storedFirst, 1).Error)
	require.NoError(t, db.First(&storedSecond, 2).Error)
	assert.Equal(t, "apimix-test-other", storedFirst.Models)
	assert.Equal(t, "apimix-test-second", storedSecond.Models)

	var meta model.Model
	require.NoError(t, db.Where("model_name = ?", opsAssistantTestChatModel).First(&meta).Error)
	assert.Equal(t, 0, meta.Status)
}

func TestOpsAssistantListingHideLeavesChannelsUntouched(t *testing.T) {
	db := setupOpsAssistantChangeTestDB(t)

	channel := model.Channel{Id: 1, Name: "supplier-a", Status: common.ChannelStatusEnabled, Group: "default", Models: opsAssistantTestChatModel}
	require.NoError(t, db.Create(&channel).Error)
	require.NoError(t, channel.UpdateAbilities(nil))
	meta := model.Model{ModelName: opsAssistantTestChatModel, Status: 1, NameRule: model.NameRuleExact}
	require.NoError(t, meta.Insert())

	change, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:       opsAssistantChangeModelListing,
		ModelNames: []string{opsAssistantTestChatModel},
		Action:     opsAssistantListingHide,
	})
	require.NoError(t, err)
	assert.Empty(t, change.channelModels)
	require.NoError(t, change.apply())

	var storedMeta model.Model
	require.NoError(t, db.First(&storedMeta, meta.Id).Error)
	assert.Equal(t, 0, storedMeta.Status)
	var abilityCount int64
	require.NoError(t, db.Model(&model.Ability{}).Where("model = ?", opsAssistantTestChatModel).Count(&abilityCount).Error)
	assert.Equal(t, int64(1), abilityCount)

	_, err = resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:       opsAssistantChangeModelListing,
		ModelNames: []string{opsAssistantTestChatModel},
		Action:     opsAssistantListingHide,
	})
	require.Error(t, err)
}

func TestOpsAssistantListingRemoveRefusesToEmptyChannel(t *testing.T) {
	db := setupOpsAssistantChangeTestDB(t)

	channel := model.Channel{Id: 1, Name: "supplier-a", Status: common.ChannelStatusEnabled, Group: "default", Models: opsAssistantTestChatModel}
	require.NoError(t, db.Create(&channel).Error)
	require.NoError(t, channel.UpdateAbilities(nil))

	_, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:       opsAssistantChangeModelListing,
		ModelNames: []string{opsAssistantTestChatModel},
		Action:     opsAssistantListingRemove,
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "supplier-a")
}

func TestOpsAssistantListingRejectsCommaInModelName(t *testing.T) {
	db := setupOpsAssistantChangeTestDB(t)

	channel := model.Channel{Id: 1, Name: "supplier-a", Status: common.ChannelStatusEnabled, Group: "default", Models: "apimix-test-other"}
	require.NoError(t, db.Create(&channel).Error)

	_, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:       opsAssistantChangeModelListing,
		ModelNames: []string{"apimix-a,apimix-b"},
		Action:     opsAssistantListingList,
		ChannelIDs: []int{1},
	})
	require.Error(t, err)
}

func TestOpsAssistantListingHideKeepsRuleMetadata(t *testing.T) {
	db := setupOpsAssistantChangeTestDB(t)

	channel := model.Channel{Id: 1, Name: "supplier-a", Status: common.ChannelStatusEnabled, Group: "default", Models: opsAssistantTestChatModel}
	require.NoError(t, db.Create(&channel).Error)
	require.NoError(t, channel.UpdateAbilities(nil))
	rule := model.Model{ModelName: "apimix-test-", Status: 1, NameRule: model.NameRulePrefix, VendorID: 7, Icon: "Apimix", Tags: "chat"}
	require.NoError(t, rule.Insert())

	change, err := resolveOpsAssistantChange(opsAssistantChangeRequest{
		Type:       opsAssistantChangeModelListing,
		ModelNames: []string{opsAssistantTestChatModel},
		Action:     opsAssistantListingHide,
	})
	require.NoError(t, err)
	require.NoError(t, change.apply())

	var exact model.Model
	require.NoError(t, db.Where("model_name = ? AND name_rule = ?", opsAssistantTestChatModel, model.NameRuleExact).First(&exact).Error)
	assert.Equal(t, 0, exact.Status)
	assert.Equal(t, 7, exact.VendorID)
	assert.Equal(t, "Apimix", exact.Icon)
	assert.Equal(t, "chat", exact.Tags)

	var storedRule model.Model
	require.NoError(t, db.First(&storedRule, rule.Id).Error)
	assert.Equal(t, 1, storedRule.Status)
}
