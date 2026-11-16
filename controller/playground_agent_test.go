package controller

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

type agentTestRuntime struct {
	method   string
	path     string
	body     []byte
	status   int
	stream   string
	dispatch func(string, string, []byte) (int, string)
	failNext error
}

func (runtime *agentTestRuntime) Do(_ context.Context, method, path string, body []byte) (*http.Response, error) {
	runtime.method, runtime.path, runtime.body = method, path, body
	status, content := runtime.status, `{"data":[]}`
	if status == 0 {
		status = http.StatusOK
	}
	if path == "/api/event" {
		content = runtime.stream
	} else if method == http.MethodGet && strings.HasPrefix(path, "/api/session/ses_") && !strings.HasSuffix(path, "/inbox") {
		content = `{"data":{"id":"` + strings.TrimPrefix(path, "/api/session/") + `","time":{}}}`
	} else if path == "/api/session/active" {
		content = `{"data":{}}`
	}
	if runtime.dispatch != nil {
		status, content = runtime.dispatch(method, path, body)
	}
	if runtime.failNext != nil {
		err := runtime.failNext
		runtime.failNext = nil
		return nil, err
	}
	return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(content))}, nil
}

func (*agentTestRuntime) Close() error { return nil }

func TestPlaygroundAgentCloseBeforeFirstUse(t *testing.T) {
	previous := playgroundAgent
	playgroundAgent = &localAgentBridge{}
	t.Cleanup(func() { playgroundAgent = previous })
	ClosePlaygroundAgent()
	_, err := playgroundAgent.do(context.Background(), http.MethodGet, "/api/session", nil)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "closed")
}

func agentTestEngine(t *testing.T, route, method string, handler gin.HandlerFunc) (*gin.Engine, *agentTestRuntime) {
	t.Helper()
	previous := playgroundAgent
	runtime := &agentTestRuntime{}
	playgroundAgent = &localAgentBridge{runtime: runtime}
	t.Cleanup(func() { playgroundAgent = previous })
	engine := gin.New()
	engine.Handle(method, route, handler)
	return engine, runtime
}

func TestPlaygroundAgentLocalBoundary(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, test := range []struct {
		name, peer, host, origin, referer, site string
		status                                  int
	}{
		{"local", "127.0.0.1:1234", "localhost:3000", "http://localhost:3000", "", "same-origin", 204},
		{"IPv6", "[::1]:1234", "[::1]:3000", "http://[::1]:3000", "", "same-origin", 204},
		{"same-origin GET referer", "127.0.0.1:1234", "localhost:3000", "", "http://localhost:3000/playground", "same-origin", 204},
		{"remote ignores forwarded peer", "192.0.2.1:1234", "localhost:3000", "http://localhost:3000", "", "same-origin", 403},
		{"DNS rebinding", "127.0.0.1:1234", "attacker.example:3000", "http://attacker.example:3000", "", "same-origin", 403},
		{"foreign origin", "127.0.0.1:1234", "localhost:3000", "https://attacker.example", "", "", 403},
		{"cross-site metadata", "127.0.0.1:1234", "localhost:3000", "http://localhost:3000", "", "cross-site", 403},
		{"missing browser origin", "127.0.0.1:1234", "localhost:3000", "", "", "", 403},
	} {
		t.Run(test.name, func(t *testing.T) {
			engine := gin.New()
			engine.GET("/", PlaygroundAgentLocalGuard, func(c *gin.Context) { c.Status(204) })
			request := httptest.NewRequest(http.MethodGet, "http://localhost:3000/", nil)
			request.Host, request.RemoteAddr = test.host, test.peer
			request.Header.Set("Origin", test.origin)
			request.Header.Set("Referer", test.referer)
			request.Header.Set("Sec-Fetch-Site", test.site)
			request.Header.Set("X-Forwarded-For", "127.0.0.1")
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)
			assert.Equal(t, test.status, recorder.Code)
		})
	}
}

func TestPlaygroundAgentRequiresLocalOwnerDashboardIdentity(t *testing.T) {
	for _, test := range []struct {
		name     string
		id, role int
		session  string
		pat      bool
		want     int
	}{
		{"owner session", 1, common.RoleRootUser, "browser-session", false, 204},
		{"personal access token", 1, common.RoleRootUser, "", true, 403},
		{"PAT cannot forge session fields", 1, common.RoleRootUser, "browser-session", true, 403},
		{"another root", 2, common.RoleRootUser, "browser-session", false, 403},
		{"ordinary user", 1, common.RoleCommonUser, "browser-session", false, 403},
		{"no dashboard session", 1, common.RoleRootUser, "", false, 403},
	} {
		t.Run(test.name, func(t *testing.T) {
			engine := gin.New()
			engine.GET("/", func(c *gin.Context) {
				c.Set("id", test.id)
				c.Set("role", test.role)
				c.Set("session_id", test.session)
				c.Set("auth_version", int64(1))
				c.Set("session_version", int64(1))
				c.Set("use_access_token", test.pat)
			}, PlaygroundAgentSessionGuard, func(c *gin.Context) { c.Status(204) })
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))
			assert.Equal(t, test.want, recorder.Code)
		})
	}
}

func TestPlaygroundAgentSessionInputAndLockedPolicy(t *testing.T) {
	directory, err := os.Getwd()
	require.NoError(t, err)
	canonical, err := filepath.EvalSymlinks(directory)
	require.NoError(t, err)
	modelsEngine, _ := agentTestEngine(t, "/models", http.MethodGet, PlaygroundAgentModels)
	modelsResponse := httptest.NewRecorder()
	modelsEngine.ServeHTTP(modelsResponse, httptest.NewRequest(http.MethodGet, "/models", nil))
	require.Equal(t, http.StatusOK, modelsResponse.Code)
	var catalog struct {
		Data []string `json:"data"`
	}
	require.NoError(t, common.Unmarshal(modelsResponse.Body.Bytes(), &catalog))
	require.NotEmpty(t, catalog.Data)
	cases := []struct {
		name, directory, model string
		want                   int
	}{
		{"unsupported model", directory, "unverified-model", 400},
		{"relative folder", ".", "gpt-6.1-sol", 400},
		{"missing folder", filepath.Join(directory, "not-an-existing-agent-workspace"), "gpt-6.1-sol", 400},
	}
	for _, model := range catalog.Data {
		cases = append(cases, struct {
			name, directory, model string
			want                   int
		}{model, directory, model, http.StatusOK})
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			engine, runtime := agentTestEngine(t, "/sessions", http.MethodPost, PlaygroundAgentCreate)
			engine.POST("/sessions/:sessionID/model", PlaygroundAgentSwitchModel)
			body, err := common.Marshal(gin.H{"directory": test.directory, "model": test.model, "permissions": []gin.H{{"action": "*", "effect": "allow"}}, "providers": gin.H{"evil": true}})
			require.NoError(t, err)
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/sessions", strings.NewReader(string(body))))
			assert.Equal(t, test.want, recorder.Code)
			if test.want == 200 {
				var sent map[string]any
				require.NoError(t, common.Unmarshal(runtime.body, &sent))
				assert.Equal(t, "/api/session", runtime.path)
				assert.Equal(t, canonical, sent["location"].(map[string]any)["directory"])
				assert.Equal(t, "playground", sent["model"].(map[string]any)["providerID"])
				assert.Equal(t, test.model, sent["model"].(map[string]any)["id"])
				assert.NotContains(t, sent, "permissions")
				assert.NotContains(t, sent, "providers")
				switchBody, err := common.Marshal(gin.H{"model": test.model})
				require.NoError(t, err)
				switchResponse := httptest.NewRecorder()
				engine.ServeHTTP(switchResponse, httptest.NewRequest(http.MethodPost, "/sessions/ses_one/model", strings.NewReader(string(switchBody))))
				assert.Equal(t, http.StatusOK, switchResponse.Code)
				assert.Equal(t, "/api/session/ses_one/model", runtime.path)
				assert.JSONEq(t, `{"model":{"providerID":"playground","id":"`+test.model+`"}}`, string(runtime.body))
			} else {
				assert.Empty(t, runtime.path)
			}
		})
	}
}

func TestPlaygroundAgentStopAndPermissionMapping(t *testing.T) {
	engine, runtime := agentTestEngine(t, "/sessions/:sessionID/stop", http.MethodPost, PlaygroundAgentStop)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/sessions/ses_one/stop", nil))
	assert.Equal(t, "/api/session/ses_one/interrupt?resume=false", runtime.path)
	assert.Equal(t, http.MethodPost, runtime.method)
	for _, decision := range []string{"once", "reject", "always", "allow"} {
		t.Run(decision, func(t *testing.T) {
			engine, runtime := agentTestEngine(t, "/sessions/:sessionID/permissions/:requestID", http.MethodPost, PlaygroundAgentPermission)
			body, err := common.Marshal(gin.H{"decision": decision})
			require.NoError(t, err)
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/sessions/ses_one/permissions/per_two", strings.NewReader(string(body))))
			if decision == "once" || decision == "reject" {
				assert.Equal(t, 200, recorder.Code)
				assert.Equal(t, "/api/session/ses_one/permission/per_two/reply", runtime.path)
			} else {
				assert.Equal(t, 400, recorder.Code)
				assert.Empty(t, runtime.path)
			}
		})
	}
	for _, id := range []string{"..", "ses_one?danger=1", "ses_one/other", "https://evil.example", "ses_"} {
		assert.False(t, agentIDValid(id, "ses_"), id)
	}
}

func TestPlaygroundAgentSessionManagementMapping(t *testing.T) {
	cases := []struct {
		name, route, method, target, body, path, forwarded string
		handler                                            gin.HandlerFunc
		status                                             int
	}{
		{"switch model", "/sessions/:sessionID/model", http.MethodPost, "/sessions/ses_one/model", `{"model":"gemini-2.5-flash"}`, "/api/session/ses_one/model", `{"model":{"id":"gemini-2.5-flash","providerID":"playground"}}`, PlaygroundAgentSwitchModel, 200},
		{"reject unknown model", "/sessions/:sessionID/model", http.MethodPost, "/sessions/ses_one/model", `{"model":"other"}`, "", "", PlaygroundAgentSwitchModel, 400},
		{"rename", "/sessions/:sessionID", http.MethodPatch, "/sessions/ses_one", `{"title":"  New name "}`, "/api/session/ses_one", `{"title":"New name"}`, PlaygroundAgentRename, 200},
		{"reject empty title", "/sessions/:sessionID", http.MethodPatch, "/sessions/ses_one", `{"title":" "}`, "", "", PlaygroundAgentRename, 400},
		{"delete", "/sessions/:sessionID", http.MethodDelete, "/sessions/ses_one", "", "/api/session/ses_one", `{"archived":true}`, PlaygroundAgentDelete, 200},
		{"reject bad delete id", "/sessions/:sessionID", http.MethodDelete, "/sessions/other", "", "", "", PlaygroundAgentDelete, 400},
		{"command", "/sessions/:sessionID/messages", http.MethodPost, "/sessions/ses_one/messages", `{"command":"caveman:compress","text":"notes.md"}`, "/api/session/ses_one/command", `{"name":"caveman:compress","text":"notes.md"}`, PlaygroundAgentPrompt, 200},
		{"reject bad command", "/sessions/:sessionID/messages", http.MethodPost, "/sessions/ses_one/messages", `{"command":"a b","text":"x"}`, "", "", PlaygroundAgentPrompt, 400},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			engine, runtime := agentTestEngine(t, tc.route, tc.method, tc.handler)
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(tc.method, tc.target, strings.NewReader(tc.body)))
			assert.Equal(t, tc.status, recorder.Code)
			assert.Equal(t, tc.path, runtime.path)
			if tc.path != "" {
				method := tc.method
				if tc.name == "delete" {
					method = http.MethodPatch
				}
				assert.Equal(t, method, runtime.method)
			}
			if tc.forwarded != "" {
				assert.JSONEq(t, tc.forwarded, string(runtime.body))
			}
		})
	}
}

func TestPlaygroundAgentPromptAttachesSkill(t *testing.T) {
	engine, runtime := agentTestEngine(t, "/sessions/:sessionID/messages", http.MethodPost, PlaygroundAgentPrompt)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/sessions/ses_one/messages", strings.NewReader(`{"text":"clean this","skill":"deslop"}`)))
	assert.Equal(t, 200, recorder.Code)
	assert.Equal(t, "/api/session/ses_one/prompt", runtime.path)
	var forwarded struct {
		Text   string `json:"text"`
		Skills []struct {
			ID string `json:"id"`
		} `json:"skills"`
	}
	require.NoError(t, common.Unmarshal(runtime.body, &forwarded))
	assert.True(t, strings.HasSuffix(forwarded.Text, "clean this"))
	require.Len(t, forwarded.Skills, 1)
	assert.Equal(t, "deslop", forwarded.Skills[0].ID)
}

func TestPlaygroundAgentHistoryRevisions(t *testing.T) {
	for _, tc := range []struct {
		name, target, body, failure string
		status                      int
	}{
		{"user save", "msg_user", `{"action":"edit","text":"changed"}`, "", 200},
		{"concurrent edits", "msg_user", `{"action":"edit","text":"changed"}`, "", 200},
		{"assistant save", "msg_answer", `{"action":"edit","text":"changed answer"}`, "", 200},
		{"delete assistant and its tools", "msg_answer", `{"action":"delete"}`, "", 200},
		{"delete user", "msg_user", `{"action":"delete"}`, "", 200},
		{"regenerate assistant", "msg_answer", `{"action":"regenerate"}`, "", 200},
		{"regenerate later response", "msg_last", `{"action":"regenerate"}`, "", 200},
		{"submit user edit", "msg_user", `{"action":"edit","text":"changed","submit":true}`, "", 200},
		{"busy", "msg_user", `{"action":"delete"}`, "active", 409},
		{"pending", "msg_user", `{"action":"delete"}`, "inbox", 409},
		{"archived", "msg_user", `{"action":"delete"}`, "archived", 409},
		{"unfinished tool", "msg_answer", `{"action":"delete"}`, "tool", 409},
		{"failed import", "msg_user", `{"action":"delete"}`, "import", 502},
		{"failed archive", "msg_user", `{"action":"delete"}`, "archive", 502},
		{"archive committed before response lost", "msg_user", `{"action":"delete"}`, "archiveCommit", 503},
		{"failed unarchive", "msg_user", `{"action":"delete"}`, "unarchive", 502},
		{"failed prompt admission", "msg_answer", `{"action":"regenerate"}`, "admission", 502},
		{"failed activation", "msg_answer", `{"action":"regenerate"}`, "activation", 502},
		{"failed activation left steering input", "msg_answer", `{"action":"regenerate"}`, "activationSteer", 503},
		{"wake committed before response lost", "msg_answer", `{"action":"regenerate"}`, "wakeCommit", 200},
		{"failed final read", "msg_user", `{"action":"edit","text":"changed"}`, "finalRead", 502},
		{"undo archive failure", "msg_user", `{"action":"edit","text":"changed"}`, "undoArchive", 200},
		{"undo archive committed before response lost", "msg_user", `{"action":"edit","text":"changed"}`, "undoCommit", 200},
		{"missing message", "msg_missing", `{"action":"delete"}`, "", 404},
		{"missing edit text", "msg_user", `{"action":"edit"}`, "", 400},
		{"empty edit text", "msg_user", `{"action":"edit","text":""}`, "", 400},
		{"whitespace edit text", "msg_answer", `{"action":"edit","text":"  "}`, "", 400},
		{"reject unsupported action", "msg_user", `{"action":"patch"}`, "", 400},
		{"reject assistant submit", "msg_answer", `{"action":"edit","text":"changed","submit":true}`, "", 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			engine, runtime := agentTestEngine(t, "/sessions/:sessionID/messages/:messageID", http.MethodPost, PlaygroundAgentMessage)
			engine.POST("/sessions/:sessionID/undo", PlaygroundAgentUndo)
			engine.POST("/sessions/:sessionID/resume", PlaygroundAgentResume)
			engine.POST("/sessions/:sessionID/messages", PlaygroundAgentPrompt)
			engine.GET("/sessions", PlaygroundAgentRead)
			var original struct {
				Info     map[string]any   `json:"info"`
				Messages []map[string]any `json:"messages"`
			}
			require.NoError(t, common.Unmarshal([]byte(`{
				"info":{"id":"ses_one","location":{"directory":"C:/workspace/project"},"model":{"providerID":"playground","id":"gemini-2.5-flash"},"time":{"created":1},"metadata":{"keep":"metadata"}},
				"messages":[
					{"id":"msg_user","type":"user","text":"original","files":[{"data":"aGVsbG8=","mime":"text/plain","source":{"type":"inline"},"name":"note.txt","description":"attachment"}],"skills":[{"id":"deslop","name":"deslop","text":"skill instructions"}],"agents":[{"name":"build"}],"metadata":{"keep":"user metadata"}},
					{"id":"msg_answer","type":"assistant","model":{"providerID":"playground","id":"gpt-6.1-sol"},"content":[{"type":"text","text":"old ","native":{"signature":"old"}},{"type":"reasoning","text":"keep reasoning","native":{"signature":"reasoning"}},{"type":"tool","id":"call_keep","name":"read","native":{"signature":"tool"},"state":{"status":"completed","input":{"path":"file.txt"},"content":[{"type":"text","text":"tool result"}]}},{"type":"text","text":"answer","native":{"signature":"old2"}}]},
					{"id":"msg_compaction","type":"compaction","status":"completed","summary":"stale original","native":{"messages":["old content"]},"metadata":{"keepID":"msg_user"}},
					{"id":"msg_later","type":"user","text":"later"},
					{"id":"msg_last","type":"assistant","content":[{"type":"text","text":"later response"}]}
				]}`), &original))
			original.Messages[0]["text"] = agentPromptPrefix + "original"
			if tc.failure == "archived" {
				original.Info["time"].(map[string]any)["archived"] = float64(2)
			}
			if tc.failure == "tool" {
				original.Messages[1]["content"].([]any)[2].(map[string]any)["state"].(map[string]any)["status"] = "running"
			}
			sessions := map[string]map[string]any{"ses_one": original.Info}
			var revised []map[string]any
			var prompts []map[string]any
			var pending bool
			var pendingDelivery string
			var deliveryChanges []string
			delivered := make(map[string]map[string]any)
			var newID string
			var paths []string
			runtime.dispatch = func(method, path string, body []byte) (int, string) {
				paths = append(paths, method+" "+path)
				status, payload := 200, any(gin.H{"data": []any{}})
				switch {
				case path == "/api/session/active":
					active := gin.H{}
					if tc.failure == "active" {
						active["ses_one"] = gin.H{"type": "running"}
					}
					payload = gin.H{"data": active}
				case strings.HasSuffix(path, "/inbox"):
					if path == "/api/session/"+newID+"/inbox" && pending {
						payload = gin.H{"data": []gin.H{{"id": prompts[0]["id"], "type": "user", "payload": prompts[0], "delivery": pendingDelivery}}}
					} else if tc.failure == "inbox" {
						payload = gin.H{"data": []gin.H{{"id": "msg_pending"}}}
					}
				case path == "/api/experimental/session/ses_one/export":
					payload = gin.H{"data": original}
				case path == "/api/experimental/session/import":
					if tc.failure == "import" {
						return 502, `{}`
					}
					var imported struct {
						Info     map[string]any   `json:"info"`
						Messages []map[string]any `json:"messages"`
						Location map[string]any   `json:"location"`
					}
					require.NoError(t, common.Unmarshal(body, &imported))
					assert.Equal(t, original.Info["location"], imported.Location, "native import uses the top-level location")
					newID = imported.Info["id"].(string)
					sessions[newID], revised = imported.Info, imported.Messages
					payload = gin.H{"data": imported.Info}
				case strings.HasSuffix(path, "/prompt"):
					if tc.failure == "admission" {
						return 502, `{}`
					}
					var prompt map[string]any
					require.NoError(t, common.Unmarshal(body, &prompt))
					prompts = append(prompts, prompt)
					pending = true
					pendingDelivery, _ = prompt["delivery"].(string)
					if pendingDelivery == "" {
						pendingDelivery = "steer"
					}
				case strings.Contains(path, "/inbox/"):
					assert.Equal(t, http.MethodPatch, method)
					var update struct {
						Delivery string `json:"delivery"`
					}
					require.NoError(t, common.Unmarshal(body, &update))
					assert.Equal(t, "/api/session/"+newID+"/inbox/"+prompts[0]["id"].(string), path)
					if !pending || update.Delivery == pendingDelivery {
						return 409, `{}`
					}
					if tc.failure == "activation" {
						return 502, `{}`
					}
					pendingDelivery = update.Delivery
					deliveryChanges = append(deliveryChanges, update.Delivery)
					if tc.failure == "activationSteer" {
						runtime.failNext = io.ErrUnexpectedEOF
						return 200, `{}`
					}
					if update.Delivery == "queue" {
						return 204, ""
					}
					pending = false
					delivered[prompts[0]["id"].(string)] = map[string]any{"id": prompts[0]["id"], "type": "user"}
					if tc.failure == "wakeCommit" {
						runtime.failNext = io.ErrUnexpectedEOF
					}
				case strings.Contains(path, "/message/"):
					message := delivered[strings.Split(path, "/message/")[1]]
					if message == nil {
						return 404, `{}`
					}
					payload = gin.H{"data": message}
				case method == http.MethodPatch:
					id := strings.TrimPrefix(path, "/api/session/")
					var patch map[string]any
					require.NoError(t, common.Unmarshal(body, &patch))
					if tc.failure == "archive" && id == "ses_one" && patch["archived"] == true || tc.failure == "unarchive" && id == newID && patch["archived"] == false {
						return 502, `{}`
					}
					if tc.failure == "undoArchive" && id == newID && patch["archived"] == true {
						return 502, `{}`
					}
					clock := sessions[id]["time"].(map[string]any)
					if patch["archived"] == true {
						clock["archived"] = float64(3)
					} else if patch["archived"] == false {
						delete(clock, "archived")
					}
					if patch["metadata"] != nil {
						sessions[id]["metadata"] = patch["metadata"]
					}
					if tc.failure == "archiveCommit" && id == "ses_one" && patch["archived"] == true || tc.failure == "undoCommit" && id == newID && patch["archived"] == true {
						runtime.failNext = io.ErrUnexpectedEOF
					}
					status = 204
				case method == http.MethodGet && strings.HasPrefix(path, "/api/session/ses_"):
					if tc.failure == "finalRead" && path == "/api/session/"+newID {
						return 502, `{}`
					}
					payload = gin.H{"data": sessions[strings.TrimPrefix(path, "/api/session/")]}
				case path == "/api/session?archived=false":
				default:
					t.Errorf("unexpected runtime request: %s %s", method, path)
				}
				encoded, err := common.Marshal(payload)
				require.NoError(t, err)
				return status, string(encoded)
			}
			recorder := httptest.NewRecorder()
			if tc.name == "concurrent edits" {
				completed := make(chan *httptest.ResponseRecorder, 2)
				for range 2 {
					go func() {
						response := httptest.NewRecorder()
						engine.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/sessions/ses_one/messages/"+tc.target, strings.NewReader(tc.body)))
						completed <- response
					}()
				}
				first, second := <-completed, <-completed
				assert.ElementsMatch(t, []int{200, 409}, []int{first.Code, second.Code}, "only one revision can replace the original")
				recorder = first
				if second.Code == 200 {
					recorder = second
				}
			} else {
				engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/sessions/ses_one/messages/"+tc.target, strings.NewReader(tc.body)))
			}
			require.Equal(t, tc.status, recorder.Code, recorder.Body.String())
			for _, path := range paths {
				assert.NotContains(t, path, "DELETE ")
				assert.NotContains(t, path, "/revert")
			}
			if tc.status != 200 {
				if tc.failure == "activation" || tc.failure == "activationSteer" || tc.failure == "finalRead" {
					var failure struct {
						Code string         `json:"code"`
						Data map[string]any `json:"data"`
					}
					require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &failure))
					assert.Equal(t, newID, failure.Data["id"], "errors after switching include the visible replacement for frontend selection")
					assert.Nil(t, failure.Data["time"].(map[string]any)["archived"])
					assert.NotNil(t, original.Info["time"].(map[string]any)["archived"])
					assert.Nil(t, sessions[newID]["time"].(map[string]any)["archived"])
					if tc.failure == "activation" || tc.failure == "activationSteer" {
						steeringFailure := tc.failure == "activationSteer"
						assert.Equal(t, "AGENT_HISTORY_ACTIVATION_FAILED", failure.Code)
						assert.Equal(t, true, failure.Data["metadata"].(map[string]any)["playgroundHistoryPending"])
						tc.failure = ""
						for range 2 {
							retry := httptest.NewRecorder()
							engine.ServeHTTP(retry, httptest.NewRequest(http.MethodPost, "/sessions/"+newID+"/resume", strings.NewReader(`{"text":"must never be forwarded"}`)))
							require.Equal(t, 200, retry.Code, retry.Body.String())
							assert.NotContains(t, retry.Body.String(), "playgroundHistoryPending")
						}
						assert.Len(t, prompts, 1, "resume wakes the original input without admitting another prompt")
						if steeringFailure {
							assert.Equal(t, []string{"steer", "queue", "steer"}, deliveryChanges, "retry must change steering input to queue before steering again")
						}
					}
					return
				}
				if tc.failure != "archived" {
					assert.Nil(t, original.Info["time"].(map[string]any)["archived"], "failure must keep the original visible")
				}
				if newID != "" {
					assert.NotNil(t, sessions[newID]["time"].(map[string]any)["archived"], "failed replacement stays recoverable and hidden")
				}
				if tc.failure == "archiveCommit" {
					assert.Contains(t, recorder.Body.String(), `"id":"ses_one"`)
				}
				return
			}
			assert.True(t, agentIDValid(newID, "ses_"))
			assert.NotEqual(t, "ses_one", newID)
			metadata := sessions[newID]["metadata"].(map[string]any)
			assert.Equal(t, "ses_one", metadata["playgroundHistoryParent"])
			assert.Equal(t, "metadata", metadata["keep"])
			assert.Equal(t, "gemini-2.5-flash", sessions[newID]["model"].(map[string]any)["id"])
			assert.NotNil(t, original.Info["time"].(map[string]any)["archived"])
			assert.Nil(t, sessions[newID]["time"].(map[string]any)["archived"])
			assert.Equal(t, agentPromptPrefix+"original", original.Messages[0]["text"])
			assert.Len(t, original.Messages, 5, "the archived transcript remains intact")
			ids := map[any]bool{}
			for _, row := range revised {
				assert.NotEqual(t, "compaction", row["type"])
				assert.True(t, agentIDValid(row["id"].(string), "msg_"))
				assert.False(t, ids[row["id"]])
				ids[row["id"]] = true
				for _, old := range original.Messages {
					assert.NotEqual(t, old["id"], row["id"])
				}
			}
			switch tc.name {
			case "user save", "concurrent edits", "undo archive failure", "undo archive committed before response lost":
				require.Len(t, revised, 4)
				assert.Equal(t, agentPromptPrefix+"changed", revised[0]["text"])
				assert.Equal(t, original.Messages[0]["files"], revised[0]["files"])
				assert.Equal(t, "later response", revised[3]["content"].([]any)[0].(map[string]any)["text"])
			case "assistant save":
				require.Len(t, revised, 4)
				parts := revised[1]["content"].([]any)
				assert.Equal(t, "changed answer", parts[0].(map[string]any)["text"])
				assert.Empty(t, parts[3].(map[string]any)["text"])
				assert.NotContains(t, parts[0], "native")
				assert.NotContains(t, parts[3], "native")
				assert.Equal(t, original.Messages[1]["content"].([]any)[1:3], parts[1:3])
			case "delete assistant and its tools", "delete user":
				assert.Len(t, revised, 3)
				assert.Equal(t, "later response", revised[2]["content"].([]any)[0].(map[string]any)["text"])
			default:
				if tc.name == "regenerate later response" {
					assert.Len(t, revised, 2)
				} else {
					assert.Empty(t, revised)
				}
				require.Len(t, prompts, 1)
				assert.Equal(t, false, prompts[0]["resume"])
				assert.Equal(t, "queue", prompts[0]["delivery"])
				assert.NotContains(t, sessions[newID]["metadata"], "playgroundHistoryPending")
				if tc.name == "regenerate assistant" {
					assert.Equal(t, agentPromptPrefix+"original", prompts[0]["text"])
					assert.Equal(t, original.Messages[0]["skills"], prompts[0]["skills"])
					assert.Equal(t, original.Messages[0]["agents"], prompts[0]["agents"])
					assert.Equal(t, original.Messages[0]["metadata"], prompts[0]["metadata"])
					files := prompts[0]["files"].([]any)
					assert.Equal(t, "data:text/plain;base64,aGVsbG8=", files[0].(map[string]any)["uri"])
					assert.Equal(t, "note.txt", files[0].(map[string]any)["name"])
				}
				if tc.name == "submit user edit" {
					assert.Equal(t, agentPromptPrefix+"changed", prompts[0]["text"])
				}
			}
			if strings.Contains(tc.name, "save") || strings.HasPrefix(tc.name, "delete") {
				assert.Empty(t, prompts, "save and delete must not start generation")
			}
			undo := httptest.NewRecorder()
			engine.ServeHTTP(undo, httptest.NewRequest(http.MethodPost, "/sessions/"+newID+"/undo", nil))
			if tc.failure == "undoArchive" || tc.failure == "undoCommit" {
				status := 502
				if tc.failure == "undoCommit" {
					status = 503
				}
				require.Equal(t, status, undo.Code, undo.Body.String())
				assert.Nil(t, original.Info["time"].(map[string]any)["archived"])
				assert.Contains(t, undo.Body.String(), `"id":"ses_one"`, "select the restored parent even when the current archive response is lost")
				return
			}
			require.Equal(t, 200, undo.Code, undo.Body.String())
			assert.Contains(t, undo.Body.String(), `"id":"ses_one"`)
			assert.Nil(t, original.Info["time"].(map[string]any)["archived"])
			assert.NotNil(t, sessions[newID]["time"].(map[string]any)["archived"])
			stale := httptest.NewRecorder()
			engine.ServeHTTP(stale, httptest.NewRequest(http.MethodPost, "/sessions/"+newID+"/messages", strings.NewReader(`{"text":"stale prompt"}`)))
			assert.Equal(t, 409, stale.Code)
			assert.Contains(t, stale.Body.String(), "AGENT_SESSION_ARCHIVED")
			listed := httptest.NewRecorder()
			engine.ServeHTTP(listed, httptest.NewRequest(http.MethodGet, "/sessions", nil))
			assert.Equal(t, "/api/session?archived=false", runtime.path)
		})
	}
}

func TestPlaygroundAgentUndoWithoutHistory(t *testing.T) {
	engine, runtime := agentTestEngine(t, "/sessions/:sessionID/undo", http.MethodPost, PlaygroundAgentUndo)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/sessions/ses_one/undo", nil))
	assert.Equal(t, 409, recorder.Code)
	assert.Contains(t, recorder.Body.String(), "AGENT_NO_HISTORY")
	assert.Equal(t, http.MethodGet, runtime.method)
}

func TestPlaygroundAgentRuntimeJSONLimit(t *testing.T) {
	_, runtime := agentTestEngine(t, "/", http.MethodGet, PlaygroundAgentRead)
	content := `{"data":{}}` + strings.Repeat(" ", 64<<20)
	runtime.dispatch = func(string, string, []byte) (int, string) { return 200, content }
	var output map[string]any
	status, err := playgroundAgent.json(context.Background(), http.MethodGet, "/api/experimental/session/ses_one/export", nil, &output)
	require.Error(t, err)
	assert.Equal(t, http.StatusBadGateway, status)
	assert.Contains(t, err.Error(), "exceeds 64 MiB")
	assert.Nil(t, output, "oversized JSON must not produce a truncated transcript")
}

func TestPlaygroundAgentExtensionsRequiresAbsoluteFolder(t *testing.T) {
	engine, runtime := agentTestEngine(t, "/extensions", http.MethodGet, PlaygroundAgentExtensions)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/extensions?directory=relative", nil))
	assert.Equal(t, 400, recorder.Code)
	assert.Empty(t, runtime.path)
	recorder = httptest.NewRecorder()
	directory := filepath.Join(t.TempDir(), "project")
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/extensions?directory="+url.QueryEscape(directory), nil))
	assert.Equal(t, 200, recorder.Code)
	parsed, err := url.ParseRequestURI(runtime.path)
	require.NoError(t, err)
	assert.Equal(t, "/api/command", parsed.Path)
	assert.Equal(t, directory, parsed.Query().Get("location[directory]"))
}

func TestPlaygroundAgentHistoryCursor(t *testing.T) {
	for _, cursor := range []string{"", "opaque+cursor/="} {
		t.Run(cursor, func(t *testing.T) {
			engine, runtime := agentTestEngine(t, "/sessions/:sessionID/messages", http.MethodGet, PlaygroundAgentRead)
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/sessions/ses_one/messages?cursor="+url.QueryEscape(cursor), nil))
			assert.Equal(t, 200, recorder.Code)
			parsed, err := url.ParseRequestURI(runtime.path)
			require.NoError(t, err)
			assert.Equal(t, "/api/session/ses_one/message", parsed.Path)
			assert.Equal(t, cursor, parsed.Query().Get("cursor"))
			if cursor == "" {
				assert.Equal(t, "asc", parsed.Query().Get("order"))
			} else {
				assert.Empty(t, parsed.Query().Get("order"), "runtime forbids combining order with an opaque cursor")
			}
		})
	}
}

func TestPlaygroundAgentStreamFiltersOtherSessionsAndSecrets(t *testing.T) {
	engine, runtime := agentTestEngine(t, "/sessions/:sessionID/events", http.MethodGet, PlaygroundAgentEvents)
	runtime.stream = "data: {\"type\":\"provider.updated\",\"data\":{\"sessionID\":\"ses_one\",\"key\":\"PRIVATE\"}}\n\n" +
		"data: {\"type\":\"session.text.delta\",\"data\":{\"sessionID\":\"ses_other\",\"text\":\"OTHER-SECRET\"}}\n\n" +
		"data: {\"type\":\"session.text.delta\",\n" + "data: \"data\":{\"sessionID\":\"ses_one\",\"text\":\"VISIBLE\"}}\n\n" +
		"data: {\"type\":\"permission.asked\",\"data\":{\"sessionID\":\"ses_one\",\"id\":\"per_one\"}}\n\n"
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/sessions/ses_one/events", nil))
	assert.Equal(t, 200, recorder.Code)
	assert.Contains(t, recorder.Header().Get("Content-Type"), "text/event-stream")
	assert.Contains(t, recorder.Body.String(), "VISIBLE")
	assert.Contains(t, recorder.Body.String(), "permission.asked")
	assert.NotContains(t, recorder.Body.String(), "PRIVATE")
	assert.NotContains(t, recorder.Body.String(), "OTHER-SECRET")
	var events []map[string]any
	for _, frame := range strings.Split(strings.TrimSpace(recorder.Body.String()), "\n\n") {
		var lines []string
		for line := range strings.SplitSeq(frame, "\n") {
			if value, ok := strings.CutPrefix(line, "data: "); ok {
				lines = append(lines, value)
			}
		}
		var event map[string]any
		require.NoError(t, common.Unmarshal([]byte(strings.Join(lines, "\n")), &event))
		events = append(events, event)
	}
	require.Len(t, events, 2)
	assert.Equal(t, "VISIBLE", events[0]["data"].(map[string]any)["text"])
	assert.Equal(t, "permission.asked", events[1]["type"])
}

func TestPlaygroundAgentRelayRejectsRevokedSessionAndModelOverride(t *testing.T) {
	oldDB, oldRedis, oldSecret := model.DB, common.RedisEnabled, common.SessionSecret
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.UserSession{}))
	model.DB, common.RedisEnabled, common.SessionSecret = db, false, "local-agent-auth-test"
	t.Cleanup(func() { model.DB, common.RedisEnabled, common.SessionSecret = oldDB, oldRedis, oldSecret })
	user := model.User{Id: 1, Username: "agent-owner", Password: "unused", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1}
	require.NoError(t, db.Create(&user).Error)
	bundle, err := service.CreateLoginSession(1, "password", "127.0.0.1", "test")
	require.NoError(t, err)
	identity, err := service.ParseAccessToken(bundle.AccessToken)
	require.NoError(t, err)
	bridge := &localAgentBridge{identity: identity}
	engine := bridge.relay()
	for _, body := range []string{`{"model":"unverified-model"}`, `{"model":"gpt-6.1-sol","group":"other-group"}`} {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		engine.ServeHTTP(recorder, request)
		assert.Equal(t, 400, recorder.Code, recorder.Body.String())
	}
	revoked, err := model.RevokeUserSession(1, bundle.Session.SID, "test-revoke")
	require.NoError(t, err)
	require.True(t, revoked)
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"gpt-6.1-sol"}`))
	request.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(recorder, request)
	assert.Equal(t, 401, recorder.Code, recorder.Body.String())
}
