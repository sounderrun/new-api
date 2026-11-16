package controller

import (
	"bufio"
	"context"
	"errors"
	"io"
	"maps"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/localagent"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

type agentRuntime interface {
	Do(context.Context, string, string, []byte) (*http.Response, error)
	Close() error
}

type localAgentBridge struct {
	init       sync.Once
	runtime    agentRuntime
	identityMu sync.RWMutex
	identity   service.AuthIdentity
	mutationMu sync.Mutex
}

var playgroundAgent = &localAgentBridge{}

const agentPromptPrefix = "Work only in this session's selected folder. Never permanently delete files or folders; use the operating system Recycle Bin. Call tools directly: the runtime pauses edits and commands for approval. Do not replace tool calls with approval questions in chat. Do not bypass a rejected permission or retry an interrupted command.\n\n"

func (b *localAgentBridge) do(ctx context.Context, method, path string, body []byte) (*http.Response, error) {
	b.init.Do(func() {
		if b.runtime != nil {
			return
		}
		directory := os.Getenv("PLAYGROUND_AGENT_DATA_DIR")
		if directory == "" {
			base := filepath.Dir(os.Getenv("SQLITE_PATH"))
			if os.Getenv("SQLITE_PATH") == "" {
				base = "data"
			}
			directory = filepath.Join(base, "playground-agent")
		}
		b.runtime = localagent.New(localagent.Config{Directory: directory, Relay: b.relay()})
	})
	if b.runtime == nil {
		return nil, errors.New("local agent runtime is closed")
	}
	return b.runtime.Do(ctx, method, path, body)
}

func ClosePlaygroundAgent() {
	playgroundAgent.init.Do(func() {})
	if playgroundAgent.runtime != nil {
		_ = playgroundAgent.runtime.Close()
	}
}

// PlaygroundAgentLocalGuard runs before dashboard authentication and permissive relay CORS.
func PlaygroundAgentLocalGuard(c *gin.Context) {
	peer, _, err := net.SplitHostPort(c.Request.RemoteAddr)
	ip := net.ParseIP(peer)
	host := ""
	parsed, parseErr := url.Parse("http://" + c.Request.Host)
	if parseErr == nil && parsed.User == nil && parsed.Path == "" {
		host = parsed.Hostname()
	}
	hostIP := net.ParseIP(host)
	if err != nil || ip == nil || !ip.IsLoopback() ||
		(!strings.EqualFold(host, "localhost") && (hostIP == nil || !hostIP.IsLoopback())) ||
		c.GetHeader("Sec-Fetch-Site") == "cross-site" || len(c.Request.Header.Values("Origin")) > 1 {
		agentError(c, http.StatusForbidden, "AGENT_LOCAL_ONLY")
		return
	}
	origin := c.GetHeader("Origin")
	if origin == "" {
		referer, parseErr := url.Parse(c.GetHeader("Referer"))
		if parseErr != nil || referer.User != nil || referer.Host == "" {
			agentError(c, http.StatusForbidden, "AGENT_ORIGIN_REQUIRED")
			return
		}
		origin = referer.Scheme + "://" + referer.Host
	}
	scheme := "http"
	if c.Request.TLS != nil {
		scheme = "https"
	}
	actual, actualErr := common.NormalizeOrigin(origin)
	expected, expectedErr := common.NormalizeOrigin(scheme + "://" + c.Request.Host)
	if actualErr != nil || expectedErr != nil || actual != expected {
		agentError(c, http.StatusForbidden, "AGENT_ORIGIN_FORBIDDEN")
		return
	}
	c.Header("Cache-Control", "no-store")
	c.Next()
}

func PlaygroundAgentSessionGuard(c *gin.Context) {
	identity, ok := middleware.GetSessionAuthIdentity(c)
	if !ok || c.GetBool("use_access_token") || identity.UserID != 1 || c.GetInt("role") != common.RoleRootUser {
		agentError(c, http.StatusForbidden, "AGENT_DASHBOARD_SESSION_REQUIRED")
		return
	}
	// The private runtime is shared by local owner 1; explicit actions renew its dashboard authorization.
	if c.Request.Method == http.MethodPost {
		playgroundAgent.identityMu.Lock()
		playgroundAgent.identity = identity
		playgroundAgent.identityMu.Unlock()
	}
	c.Next()
}

func agentError(c *gin.Context, status int, code string) {
	message := "Operation failed"
	if status == http.StatusBadRequest {
		message = "Invalid parameters"
	} else if status == http.StatusForbidden || status == http.StatusUnauthorized {
		message = "Unauthorized, insufficient privileges"
	}
	common.ApiErrorStatus(c, status, common.NewMessage(message), gin.H{"code": code})
	c.Abort()
}

func agentModelAllowed(model string) bool {
	return slices.Contains(localagent.Models, model)
}

func agentIDValid(id, prefix string) bool {
	if !strings.HasPrefix(id, prefix) || len(id) <= len(prefix) || len(id) > 128 {
		return false
	}
	for _, char := range id {
		if char != '_' && char != '-' && (char < 'a' || char > 'z') && (char < 'A' || char > 'Z') && (char < '0' || char > '9') {
			return false
		}
	}
	return true
}

func PlaygroundAgentModels(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"data": localagent.Models})
}

func PlaygroundAgentCreate(c *gin.Context) {
	var input struct {
		Directory string `json:"directory"`
		Model     string `json:"model"`
		Title     string `json:"title"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
	if common.DecodeJson(c.Request.Body, &input) != nil || !agentModelAllowed(input.Model) || !filepath.IsAbs(input.Directory) || len(input.Title) > 200 {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_SESSION")
		return
	}
	directory, err := filepath.EvalSymlinks(filepath.Clean(input.Directory))
	if err != nil {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_FOLDER")
		return
	}
	info, err := os.Stat(directory)
	if err != nil || !info.IsDir() || strings.HasPrefix(directory, `\\`) {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_FOLDER")
		return
	}
	body, err := common.Marshal(gin.H{"title": input.Title, "location": gin.H{"directory": directory}, "model": gin.H{"providerID": "playground", "id": input.Model}})
	if err != nil {
		agentError(c, http.StatusInternalServerError, "AGENT_INVALID_SESSION")
		return
	}
	playgroundAgent.forward(c, http.MethodPost, "/api/session", body)
}

func PlaygroundAgentRead(c *gin.Context) {
	id := c.Param("sessionID")
	path := "/api/session"
	if id == "" {
		path += "?archived=false"
	}
	if id != "" {
		if !agentIDValid(id, "ses_") {
			agentError(c, http.StatusBadRequest, "AGENT_INVALID_SESSION")
			return
		}
		path += "/" + id
	}
	switch {
	case strings.HasSuffix(c.FullPath(), "/messages"):
		path += "/message?limit=200"
		if cursor := c.Query("cursor"); cursor != "" {
			path += "&cursor=" + url.QueryEscape(cursor)
		} else {
			path += "&order=asc"
		}
	case strings.HasSuffix(c.FullPath(), "/diff"):
		path += "/diff"
	case strings.HasSuffix(c.FullPath(), "/permissions"):
		path += "/permission"
	}
	playgroundAgent.forward(c, http.MethodGet, path, nil)
}

func PlaygroundAgentPrompt(c *gin.Context) {
	id := c.Param("sessionID")
	var input struct {
		Text    string `json:"text"`
		Skill   string `json:"skill"`
		Command string `json:"command"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
	if !agentIDValid(id, "ses_") || common.DecodeJson(c.Request.Body, &input) != nil ||
		(input.Skill != "" && !agentNameValid(input.Skill)) || (input.Command != "" && !agentNameValid(input.Command)) ||
		(input.Command == "" && strings.TrimSpace(input.Text) == "") {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_MESSAGE")
		return
	}
	playgroundAgent.mutationMu.Lock()
	defer playgroundAgent.mutationMu.Unlock()
	if agentMutableSession(c, id, false) == nil {
		return
	}
	if input.Command != "" {
		body, _ := common.Marshal(gin.H{"name": input.Command, "text": input.Text})
		playgroundAgent.forward(c, http.MethodPost, "/api/session/"+id+"/command", body)
		return
	}
	text := agentPromptPrefix + strings.TrimPrefix(input.Text, agentPromptPrefix)
	payload := gin.H{"text": text}
	if input.Skill != "" {
		payload["skills"] = []gin.H{{"id": input.Skill}}
	}
	body, _ := common.Marshal(payload)
	playgroundAgent.forward(c, http.MethodPost, "/api/session/"+id+"/prompt", body)
}

// agentNameValid accepts skill and command names such as "caveman:compress".
func agentNameValid(name string) bool {
	if len(name) == 0 || len(name) > 128 {
		return false
	}
	for _, char := range name {
		if !(char >= 'a' && char <= 'z' || char >= 'A' && char <= 'Z' || char >= '0' && char <= '9' || strings.ContainsRune("._:-", char)) {
			return false
		}
	}
	return true
}

func PlaygroundAgentSwitchModel(c *gin.Context) {
	id := c.Param("sessionID")
	var input struct {
		Model string `json:"model"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	if !agentIDValid(id, "ses_") || common.DecodeJson(c.Request.Body, &input) != nil || !agentModelAllowed(input.Model) {
		agentError(c, http.StatusBadRequest, "AGENT_MODEL_NOT_ALLOWED")
		return
	}
	playgroundAgent.mutationMu.Lock()
	defer playgroundAgent.mutationMu.Unlock()
	if agentMutableSession(c, id, true) == nil {
		return
	}
	body, _ := common.Marshal(gin.H{"model": gin.H{"providerID": "playground", "id": input.Model}})
	playgroundAgent.forward(c, http.MethodPost, "/api/session/"+id+"/model", body)
}

func PlaygroundAgentRename(c *gin.Context) {
	id := c.Param("sessionID")
	var input struct {
		Title string `json:"title"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	if !agentIDValid(id, "ses_") || common.DecodeJson(c.Request.Body, &input) != nil {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_SESSION")
		return
	}
	title := strings.TrimSpace(input.Title)
	if title == "" || len(title) > 200 {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_TITLE")
		return
	}
	playgroundAgent.mutationMu.Lock()
	defer playgroundAgent.mutationMu.Unlock()
	if agentMutableSession(c, id, true) == nil {
		return
	}
	body, _ := common.Marshal(gin.H{"title": title})
	playgroundAgent.forward(c, http.MethodPatch, "/api/session/"+id, body)
}

func PlaygroundAgentDelete(c *gin.Context) {
	id := c.Param("sessionID")
	if !agentIDValid(id, "ses_") {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_SESSION")
		return
	}
	playgroundAgent.mutationMu.Lock()
	defer playgroundAgent.mutationMu.Unlock()
	if agentMutableSession(c, id, true) == nil {
		return
	}
	body, _ := common.Marshal(gin.H{"archived": true})
	playgroundAgent.forward(c, http.MethodPatch, "/api/session/"+id, body)
}

func (b *localAgentBridge) json(ctx context.Context, method, path string, input, output any) (int, error) {
	var body []byte
	if input != nil {
		var err error
		body, err = common.Marshal(input)
		if err != nil {
			return http.StatusInternalServerError, err
		}
	}
	response, err := b.do(ctx, method, path, body)
	if err != nil {
		return http.StatusServiceUnavailable, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return response.StatusCode, errors.New("local agent request failed")
	}
	if output != nil {
		const limit = 64 << 20
		body, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
		if err != nil {
			return http.StatusBadGateway, err
		}
		if len(body) > limit {
			return http.StatusBadGateway, errors.New("local agent response exceeds 64 MiB")
		}
		if err := common.Unmarshal(body, output); err != nil {
			return http.StatusBadGateway, err
		}
	}
	return response.StatusCode, nil
}

func agentRuntimeJSON(c *gin.Context, method, path string, input, output any) bool {
	status, err := playgroundAgent.json(c.Request.Context(), method, path, input, output)
	if err != nil {
		agentError(c, status, "AGENT_RUNTIME_UNAVAILABLE")
		return false
	}
	return true
}

func agentHistoryError(c *gin.Context, status int, code string, session map[string]any) {
	common.ApiErrorStatus(c, status, common.NewMessage("Operation failed"), gin.H{"code": code, "data": session})
	c.Abort()
}

func agentActivateHistory(c *gin.Context, session map[string]any) bool {
	id, _ := session["id"].(string)
	metadata, _ := session["metadata"].(map[string]any)
	promptID, _ := metadata["playgroundHistoryPrompt"].(string)
	if !agentIDValid(promptID, "msg_") {
		agentHistoryError(c, http.StatusConflict, "AGENT_NO_PENDING_HISTORY", session)
		return false
	}
	if metadata["playgroundHistoryPending"] != true {
		return true
	}
	var inbox struct {
		Data []struct {
			ID       string `json:"id"`
			Type     string `json:"type"`
			Delivery string `json:"delivery"`
		} `json:"data"`
	}
	status, err := playgroundAgent.json(c.Request.Context(), http.MethodGet, "/api/session/"+id+"/inbox", nil, &inbox)
	if err != nil {
		agentHistoryError(c, status, "AGENT_HISTORY_ACTIVATION_FAILED", session)
		return false
	}
	pending := false
	delivery := ""
	for _, item := range inbox.Data {
		if item.ID == promptID && item.Type == "user" {
			pending = true
			delivery = item.Delivery
			break
		}
	}
	if pending && delivery == "steer" {
		status, err = playgroundAgent.json(c.Request.Context(), http.MethodPatch, "/api/session/"+id+"/inbox/"+promptID, gin.H{"delivery": "queue"}, nil)
	}
	if pending && err == nil {
		status, err = playgroundAgent.json(c.Request.Context(), http.MethodPatch, "/api/session/"+id+"/inbox/"+promptID, gin.H{"delivery": "steer"}, nil)
	}
	if !pending || err != nil {
		var delivered struct {
			Data map[string]any `json:"data"`
		}
		readStatus, readErr := playgroundAgent.json(c.Request.Context(), http.MethodGet, "/api/session/"+id+"/message/"+promptID, nil, &delivered)
		if readErr != nil || delivered.Data["id"] != promptID || delivered.Data["type"] != "user" {
			if err == nil {
				status = readStatus
				if readErr == nil || readStatus == http.StatusNotFound {
					status = http.StatusConflict
				}
			}
			agentHistoryError(c, status, "AGENT_HISTORY_ACTIVATION_FAILED", session)
			return false
		}
	}
	updated := maps.Clone(metadata)
	delete(updated, "playgroundHistoryPending")
	status, err = playgroundAgent.json(c.Request.Context(), http.MethodPatch, "/api/session/"+id, gin.H{"metadata": updated}, nil)
	if err != nil {
		agentHistoryError(c, status, "AGENT_HISTORY_ACTIVATION_FAILED", session)
		return false
	}
	session["metadata"] = updated
	return true
}

func agentMutableSession(c *gin.Context, id string, idle bool) map[string]any {
	var session struct {
		Data map[string]any `json:"data"`
	}
	if !agentRuntimeJSON(c, http.MethodGet, "/api/session/"+id, nil, &session) {
		return nil
	}
	if session.Data["id"] != id {
		agentError(c, http.StatusBadGateway, "AGENT_RUNTIME_UNAVAILABLE")
		return nil
	}
	if clock, ok := session.Data["time"].(map[string]any); ok && clock["archived"] != nil {
		agentError(c, http.StatusConflict, "AGENT_SESSION_ARCHIVED")
		return nil
	}
	if !idle {
		return session.Data
	}
	var active struct {
		Data map[string]any `json:"data"`
	}
	if !agentRuntimeJSON(c, http.MethodGet, "/api/session/active", nil, &active) {
		return nil
	}
	if active.Data[id] != nil || session.Data["revert"] != nil {
		agentError(c, http.StatusConflict, "AGENT_SESSION_BUSY")
		return nil
	}
	var inbox struct {
		Data []any `json:"data"`
	}
	if !agentRuntimeJSON(c, http.MethodGet, "/api/session/"+id+"/inbox", nil, &inbox) {
		return nil
	}
	if len(inbox.Data) != 0 {
		agentError(c, http.StatusConflict, "AGENT_INBOX_PENDING")
		return nil
	}
	return session.Data
}

func PlaygroundAgentMessage(c *gin.Context) {
	id, messageID := c.Param("sessionID"), c.Param("messageID")
	var input struct {
		Action string  `json:"action"`
		Text   *string `json:"text"`
		Submit bool    `json:"submit"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
	if !agentIDValid(id, "ses_") || !agentIDValid(messageID, "msg_") || common.DecodeJson(c.Request.Body, &input) != nil ||
		!slices.Contains([]string{"edit", "delete", "regenerate"}, input.Action) || (input.Action == "edit" && (input.Text == nil || strings.TrimSpace(*input.Text) == "")) ||
		(input.Submit && input.Action != "edit") {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_MESSAGE")
		return
	}
	playgroundAgent.mutationMu.Lock()
	defer playgroundAgent.mutationMu.Unlock()
	originalSession := agentMutableSession(c, id, true)
	if originalSession == nil {
		return
	}
	var exported struct {
		Data struct {
			Info     map[string]any   `json:"info"`
			Messages []map[string]any `json:"messages"`
		} `json:"data"`
	}
	if !agentRuntimeJSON(c, http.MethodGet, "/api/experimental/session/"+id+"/export", nil, &exported) {
		return
	}
	info, messages := exported.Data.Info, exported.Data.Messages
	index := slices.IndexFunc(messages, func(message map[string]any) bool { return message["id"] == messageID })
	if info["id"] != id {
		agentError(c, http.StatusBadGateway, "AGENT_RUNTIME_UNAVAILABLE")
		return
	}
	if index < 0 {
		agentError(c, http.StatusNotFound, "AGENT_MESSAGE_NOT_FOUND")
		return
	}
	message := messages[index]
	if message["type"] != "user" && message["type"] != "assistant" || input.Submit && message["type"] != "user" {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_MESSAGE")
		return
	}
	if input.Action == "delete" && message["type"] == "assistant" {
		content, _ := message["content"].([]any)
		for _, value := range content {
			part, _ := value.(map[string]any)
			if part["type"] == "tool" {
				state, _ := part["state"].(map[string]any)
				if state["status"] != "completed" && state["status"] != "error" {
					agentError(c, http.StatusConflict, "AGENT_MESSAGE_BUSY")
					return
				}
			}
		}
	}
	if input.Action == "edit" {
		if message["type"] == "user" {
			message["text"] = agentPromptPrefix + strings.TrimPrefix(*input.Text, agentPromptPrefix)
		} else {
			content, _ := message["content"].([]any)
			found := false
			for _, value := range content {
				part, ok := value.(map[string]any)
				if !ok || part["type"] != "text" {
					continue
				}
				part["text"] = ""
				if !found {
					part["text"] = *input.Text
					found = true
				}
				delete(part, "native")
			}
			if !found {
				agentError(c, http.StatusBadRequest, "AGENT_MESSAGE_NOT_EDITABLE")
				return
			}
		}
	}
	var prompt map[string]any
	if input.Action == "regenerate" || input.Submit {
		for index >= 0 && messages[index]["type"] != "user" {
			index--
		}
		if index < 0 {
			agentError(c, http.StatusBadRequest, "AGENT_INVALID_MESSAGE")
			return
		}
		user := messages[index]
		text, _ := user["text"].(string)
		prompt = map[string]any{"id": "msg_" + uuid.NewString(), "text": agentPromptPrefix + strings.TrimPrefix(text, agentPromptPrefix), "resume": false, "delivery": "queue"}
		for _, key := range []string{"agents", "skills", "metadata"} {
			if user[key] != nil {
				prompt[key] = user[key]
			}
		}
		files := make([]map[string]any, 0)
		if attachments, ok := user["files"].([]any); ok {
			for _, value := range attachments {
				file, ok := value.(map[string]any)
				if !ok {
					agentError(c, http.StatusBadGateway, "AGENT_RUNTIME_UNAVAILABLE")
					return
				}
				mime, _ := file["mime"].(string)
				data, _ := file["data"].(string)
				attachment := map[string]any{"uri": "data:" + mime + ";base64," + data}
				for _, key := range []string{"name", "description", "mention"} {
					if file[key] != nil {
						attachment[key] = file[key]
					}
				}
				files = append(files, attachment)
			}
		}
		if len(files) != 0 {
			prompt["files"] = files
		}
		messages = messages[:index]
	} else if input.Action == "delete" {
		messages = append(messages[:index], messages[index+1:]...)
	}
	revised := make([]map[string]any, 0, len(messages))
	for _, row := range messages {
		if row["type"] == "compaction" {
			continue
		}
		row["id"] = "msg_" + uuid.NewString()
		revised = append(revised, row)
	}
	newID := "ses_" + uuid.NewString()
	info["id"] = newID
	metadata, _ := info["metadata"].(map[string]any)
	if metadata == nil {
		metadata = make(map[string]any)
	}
	metadata["playgroundHistoryParent"] = id
	delete(metadata, "playgroundHistoryPending")
	delete(metadata, "playgroundHistoryPrompt")
	if prompt != nil {
		metadata["playgroundHistoryPending"] = true
		metadata["playgroundHistoryPrompt"] = prompt["id"]
	}
	info["metadata"] = metadata
	clock, ok := info["time"].(map[string]any)
	if !ok {
		agentError(c, http.StatusBadGateway, "AGENT_RUNTIME_UNAVAILABLE")
		return
	}
	clock["archived"] = time.Now().UnixMilli()
	var imported struct {
		Data map[string]any `json:"data"`
	}
	if !agentRuntimeJSON(c, http.MethodPost, "/api/experimental/session/import", gin.H{"info": info, "messages": revised, "location": info["location"]}, &imported) {
		return
	}
	if imported.Data["id"] != newID {
		agentError(c, http.StatusBadGateway, "AGENT_RUNTIME_UNAVAILABLE")
		return
	}
	if prompt != nil && !agentRuntimeJSON(c, http.MethodPost, "/api/session/"+newID+"/prompt", prompt, nil) {
		return
	}
	if !agentRuntimeJSON(c, http.MethodPatch, "/api/session/"+newID, gin.H{"archived": false}, nil) {
		return
	}
	if clock, ok := imported.Data["time"].(map[string]any); ok {
		delete(clock, "archived")
	}
	if status, err := playgroundAgent.json(c.Request.Context(), http.MethodPatch, "/api/session/"+id, gin.H{"archived": true}, nil); err != nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 10*time.Second)
		defer cancel()
		visible := imported.Data
		if _, restoreErr := playgroundAgent.json(cleanup, http.MethodPatch, "/api/session/"+id, gin.H{"archived": false}, nil); restoreErr == nil {
			visible = originalSession
			_, _ = playgroundAgent.json(cleanup, http.MethodPatch, "/api/session/"+newID, gin.H{"archived": true}, nil)
		}
		agentHistoryError(c, status, "AGENT_HISTORY_SWITCH_FAILED", visible)
		return
	}
	if prompt != nil && !agentActivateHistory(c, imported.Data) {
		return
	}
	var result struct {
		Data map[string]any `json:"data"`
	}
	if status, err := playgroundAgent.json(c.Request.Context(), http.MethodGet, "/api/session/"+newID, nil, &result); err != nil {
		agentHistoryError(c, status, "AGENT_RUNTIME_UNAVAILABLE", imported.Data)
		return
	}
	c.JSON(http.StatusOK, result)
}

func PlaygroundAgentResume(c *gin.Context) {
	id := c.Param("sessionID")
	if !agentIDValid(id, "ses_") {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_SESSION")
		return
	}
	playgroundAgent.mutationMu.Lock()
	defer playgroundAgent.mutationMu.Unlock()
	session := agentMutableSession(c, id, false)
	if session != nil && agentActivateHistory(c, session) {
		c.JSON(http.StatusOK, gin.H{"data": session})
	}
}

func PlaygroundAgentUndo(c *gin.Context) {
	id := c.Param("sessionID")
	if !agentIDValid(id, "ses_") {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_SESSION")
		return
	}
	playgroundAgent.mutationMu.Lock()
	defer playgroundAgent.mutationMu.Unlock()
	session := agentMutableSession(c, id, true)
	if session == nil {
		return
	}
	metadata, _ := session["metadata"].(map[string]any)
	parent, _ := metadata["playgroundHistoryParent"].(string)
	if !agentIDValid(parent, "ses_") || parent == id {
		agentError(c, http.StatusConflict, "AGENT_NO_HISTORY")
		return
	}
	var previous struct {
		Data map[string]any `json:"data"`
	}
	if !agentRuntimeJSON(c, http.MethodGet, "/api/session/"+parent, nil, &previous) {
		return
	}
	clock, _ := previous.Data["time"].(map[string]any)
	if previous.Data["id"] != parent || clock["archived"] == nil {
		agentError(c, http.StatusConflict, "AGENT_NO_HISTORY")
		return
	}
	if !agentRuntimeJSON(c, http.MethodPatch, "/api/session/"+parent, gin.H{"archived": false}, nil) {
		return
	}
	delete(clock, "archived")
	if status, err := playgroundAgent.json(c.Request.Context(), http.MethodPatch, "/api/session/"+id, gin.H{"archived": true}, nil); err != nil {
		agentHistoryError(c, status, "AGENT_HISTORY_SWITCH_FAILED", previous.Data)
		return
	}
	c.JSON(http.StatusOK, previous)
}

// PlaygroundAgentExtensions lists the skills, MCP servers, commands and Claude
// Code plugins available to agent sessions in a folder.
func PlaygroundAgentExtensions(c *gin.Context) {
	directory := c.Query("directory")
	if !filepath.IsAbs(directory) {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_FOLDER")
		return
	}
	query := "?location%5Bdirectory%5D=" + url.QueryEscape(filepath.Clean(directory))
	result := gin.H{"plugins": localagent.ClaudePlugins()}
	for _, source := range [][2]string{{"skills", "/api/skill"}, {"mcp", "/api/mcp"}, {"commands", "/api/command"}} {
		response, err := playgroundAgent.do(c.Request.Context(), http.MethodGet, source[1]+query, nil)
		if err != nil {
			common.SysError(common.LogText("local agent runtime unavailable: %v", err))
			agentError(c, http.StatusServiceUnavailable, "AGENT_RUNTIME_UNAVAILABLE")
			return
		}
		var payload struct {
			Data []map[string]any `json:"data"`
		}
		err = common.DecodeJson(response.Body, &payload)
		_ = response.Body.Close()
		if err != nil || response.StatusCode != http.StatusOK {
			agentError(c, http.StatusBadGateway, "AGENT_RUNTIME_UNAVAILABLE")
			return
		}
		items := make([]map[string]any, 0, len(payload.Data))
		for _, item := range payload.Data {
			delete(item, "content")
			items = append(items, item)
		}
		result[source[0]] = items
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

func PlaygroundAgentStop(c *gin.Context) {
	id := c.Param("sessionID")
	if !agentIDValid(id, "ses_") {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_SESSION")
		return
	}
	playgroundAgent.forward(c, http.MethodPost, "/api/session/"+id+"/interrupt?resume=false", nil)
}

func PlaygroundAgentPermission(c *gin.Context) {
	id, permission := c.Param("sessionID"), c.Param("requestID")
	var input struct {
		Decision string `json:"decision"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	if !agentIDValid(id, "ses_") || !agentIDValid(permission, "per_") || common.DecodeJson(c.Request.Body, &input) != nil || (input.Decision != "once" && input.Decision != "reject") {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_PERMISSION")
		return
	}
	body, _ := common.Marshal(input)
	playgroundAgent.forward(c, http.MethodPost, "/api/session/"+id+"/permission/"+permission+"/reply", body)
}

func (b *localAgentBridge) forward(c *gin.Context, method, path string, body []byte) {
	response, err := b.do(c.Request.Context(), method, path, body)
	if err != nil {
		common.SysError(common.LogText("local agent runtime unavailable: %v", err))
		agentError(c, http.StatusServiceUnavailable, "AGENT_RUNTIME_UNAVAILABLE")
		return
	}
	defer response.Body.Close()
	c.Header("Content-Type", "application/json")
	c.Status(response.StatusCode)
	_, _ = io.Copy(c.Writer, response.Body)
}

func agentEventMatches(raw []byte, sessionID string) bool {
	var event struct {
		Type string `json:"type"`
		Data struct {
			SessionID string `json:"sessionID"`
			ID        string `json:"id"`
			Session   struct {
				ID string `json:"id"`
			} `json:"session"`
		} `json:"data"`
	}
	if common.Unmarshal(raw, &event) != nil || (!strings.HasPrefix(event.Type, "session.") && !strings.HasPrefix(event.Type, "permission.")) {
		return false
	}
	return event.Data.SessionID == sessionID || event.Data.Session.ID == sessionID || (event.Type == "session.updated" && event.Data.ID == sessionID)
}

func PlaygroundAgentEvents(c *gin.Context) {
	id := c.Param("sessionID")
	if !agentIDValid(id, "ses_") {
		agentError(c, http.StatusBadRequest, "AGENT_INVALID_SESSION")
		return
	}
	exists, err := playgroundAgent.do(c.Request.Context(), http.MethodGet, "/api/session/"+id, nil)
	if err != nil {
		agentError(c, http.StatusServiceUnavailable, "AGENT_RUNTIME_UNAVAILABLE")
		return
	}
	_ = exists.Body.Close()
	if exists.StatusCode != http.StatusOK {
		agentError(c, exists.StatusCode, "AGENT_SESSION_NOT_FOUND")
		return
	}
	response, err := playgroundAgent.do(c.Request.Context(), http.MethodGet, "/api/event", nil)
	if err != nil {
		agentError(c, http.StatusServiceUnavailable, "AGENT_RUNTIME_UNAVAILABLE")
		return
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		agentError(c, http.StatusBadGateway, "AGENT_STREAM_UNAVAILABLE")
		return
	}
	c.Header("Content-Type", "text/event-stream")
	c.Header("X-Accel-Buffering", "no")
	c.Writer.Flush()
	scanner := bufio.NewScanner(response.Body)
	scanner.Buffer(make([]byte, 4096), 8<<20)
	var frame strings.Builder
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			raw := []byte(frame.String())
			if agentEventMatches(raw, id) {
				frame := "data: " + strings.ReplaceAll(string(raw), "\n", "\ndata: ") + "\n\n"
				if _, err := c.Writer.Write([]byte(frame)); err != nil {
					return
				}
				c.Writer.Flush()
			}
			frame.Reset()
		} else if value, ok := strings.CutPrefix(line, "data:"); ok {
			if frame.Len()+len(value) > 8<<20 {
				_, _ = c.Writer.Write([]byte("event: error\ndata: {\"code\":\"AGENT_STREAM_INTERRUPTED\"}\n\n"))
				c.Writer.Flush()
				return
			}
			if frame.Len() > 0 {
				frame.WriteByte('\n')
			}
			frame.WriteString(strings.TrimPrefix(value, " "))
		} else if strings.HasPrefix(line, ":") {
			if _, err := c.Writer.Write([]byte(": keepalive\n\n")); err != nil {
				return
			}
			c.Writer.Flush()
		}
	}
	if scanner.Err() != nil && c.Request.Context().Err() == nil {
		_, _ = c.Writer.Write([]byte("event: error\ndata: {\"code\":\"AGENT_STREAM_INTERRUPTED\"}\n\n"))
		c.Writer.Flush()
	}
}

func (b *localAgentBridge) relay() http.Handler {
	engine := gin.New()
	engine.Use(gin.Recovery(), middleware.I18n(), middleware.BodyStorageCleanup(), middleware.SystemPerformanceCheck())
	engine.POST("/v1/chat/completions", func(c *gin.Context) {
		b.identityMu.RLock()
		identity := b.identity
		b.identityMu.RUnlock()
		_, user, err := service.ValidateLoginSession(identity)
		if err != nil || user == nil || user.Id != 1 || user.Role != common.RoleRootUser {
			agentError(c, http.StatusUnauthorized, "AGENT_SESSION_REVOKED")
			return
		}
		var input middleware.ModelRequest
		if common.UnmarshalBodyReusable(c, &input) != nil || !agentModelAllowed(input.Model) || input.Group != "" {
			agentError(c, http.StatusBadRequest, "AGENT_MODEL_NOT_ALLOWED")
			return
		}
		c.Set("id", user.Id)
		c.Set("username", user.Username)
		c.Set("role", user.Role)
		c.Set("group", user.Group)
		c.Set("user_group", user.Group)
		c.Set("use_access_token", false)
		user.WriteContext(c)
		common.SetContextKey(c, constant.ContextKeyUsingGroup, user.Group)
		c.Request.URL.Path = "/pg/chat/completions"
		c.Next()
	}, middleware.Distribute(), Playground)
	return engine
}
