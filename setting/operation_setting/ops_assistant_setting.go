package operation_setting

import "github.com/QuantumNous/new-api/setting/config"

// OpsAssistantSetting configures the admin-only operations assistant.
type OpsAssistantSetting struct {
	// Model is the chat model that drives the assistant. Empty lets the
	// dashboard pick a default from the administrator's available models.
	Model string `json:"model"`
}

var opsAssistantSetting = OpsAssistantSetting{}

func init() {
	config.GlobalConfig.Register("ops_assistant_setting", &opsAssistantSetting)
}

func GetOpsAssistantSetting() *OpsAssistantSetting {
	return &opsAssistantSetting
}
