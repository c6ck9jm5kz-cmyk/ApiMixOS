package model

// OpsAssistantLogGroup counts relay logs for one channel/model pair.
type OpsAssistantLogGroup struct {
	ChannelId int    `json:"channel_id"`
	ModelName string `json:"model_name"`
	Count     int64  `json:"count" gorm:"column:log_count"`
}

// OpsAssistantLogSample is the admin-only excerpt of one relay error log.
type OpsAssistantLogSample struct {
	CreatedAt int64  `json:"created_at"`
	Content   string `json:"content"`
}

// GetOpsAssistantLogGroups counts logs of one type per channel/model pair
// since startTimestamp, most frequent first.
func GetOpsAssistantLogGroups(logType int, startTimestamp int64, limit int) ([]OpsAssistantLogGroup, error) {
	var groups []OpsAssistantLogGroup
	query := LOG_DB.Model(&Log{}).
		Select("channel_id, model_name, count(*) as log_count").
		Where("type = ? AND created_at >= ?", logType, startTimestamp).
		Group("channel_id, model_name").
		Order("log_count desc")
	if limit > 0 {
		query = query.Limit(limit)
	}
	err := query.Scan(&groups).Error
	return groups, err
}

// GetOpsAssistantErrorSamples returns the newest relay error messages for one
// channel/model pair since startTimestamp.
func GetOpsAssistantErrorSamples(channelId int, modelName string, startTimestamp int64, limit int) ([]OpsAssistantLogSample, error) {
	var samples []OpsAssistantLogSample
	err := LOG_DB.Model(&Log{}).
		Select("created_at, content").
		Where("type = ? AND created_at >= ? AND channel_id = ? AND model_name = ?", LogTypeError, startTimestamp, channelId, modelName).
		Order("id desc").
		Limit(limit).
		Scan(&samples).Error
	return samples, err
}

// GetOpsAssistantFailedTasks returns the newest failed asynchronous tasks
// (video, music) submitted since startTimestamp.
func GetOpsAssistantFailedTasks(startTimestamp int64, limit int) ([]*Task, error) {
	var tasks []*Task
	err := DB.Model(&Task{}).
		Select("id, channel_id, platform, action, fail_reason, submit_time, properties").
		Where("status = ? AND submit_time >= ?", TaskStatusFailure, startTimestamp).
		Order("id desc").
		Limit(limit).
		Find(&tasks).Error
	return tasks, err
}

// CountOpsAssistantTasks counts asynchronous tasks submitted since
// startTimestamp, optionally restricted to one status.
func CountOpsAssistantTasks(startTimestamp int64, status TaskStatus) (int64, error) {
	var count int64
	query := DB.Model(&Task{}).Where("submit_time >= ?", startTimestamp)
	if status != "" {
		query = query.Where("status = ?", status)
	}
	err := query.Count(&count).Error
	return count, err
}
