package localagent

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
)

type Config struct {
	Executable string
	Directory  string
	Relay      http.Handler
}

var Models = []string{
	"gpt-6.2-sol",
	"gpt-6.1-sol",
	"gemini-2.5-flash",
	"claude-haiku-5-5",
	"claude-haiku-5.5-max",
	"claude-haiku-5.5-thinking",
	"claude-opus-4.6",
	"claude-opus-4.6-thinking",
	"claude-sonnet-4.6",
	"claude-sonnet-4.6-thinking",
	"claude-sonnet-5",
	"claude-sonnet-5-5",
	"claude-sonnet-5.5-max",
	"claude-sonnet-5.5-thinking",
	"codestral-2508",
	"codestral-latest",
	"command-a-plus",
	"command-a-reasoning",
	"command-r-plus",
	"deepseek-v4-1-flash-high",
	"deepseek-v4-1-flash-max",
	"deepseek-v4-flash-0731",
	"deepseek-v4-flash-0731-thinking",
	"deepseek-v4-pro",
	"ernie-5-5-flash-preview",
	"flint-v1.0",
	"gemini-3-flash-preview",
	"gemini-3.1-flash-lite",
	"gemini-3.1-flash-lite-preview",
	"gemini-3.1-pro",
	"gemini-3.1-pro-preview",
	"gemini-3.1-pro-preview-customtools",
	"gemini-3.5-flash",
	"gemini-3.5-flash-lite",
	"gemini-3.6-flash",
	"gemini-3.7-flash",
	"gemini-3.8-flash",
	"gemini-3.8-flash-high",
	"gemini-3.8-flash-low",
	"gemini-3.8-flash-medium",
	"gemini-3.8-flash-tiered",
	"gemini-4-argon",
	"gemini-4-argon-high",
	"gemini-4-carbon",
	"gemini-4-hydrogen",
	"gemini-4-hydrogen-xhigh",
	"gemini-4-neon",
	"gemma-4-26b-a4b-it",
	"gemma-4-31b-it",
	"glm-4.7-flash",
	"glm-5.2",
	"glm-5.3",
	"glm-5.3-flash",
	"glm-5.3-flash-thinking",
	"gpt-4o",
	"gpt-5.4",
	"gpt-5.4-mini",
	"gpt-5.5",
	"gpt-5.6-luna",
	"gpt-5.6-terra",
	"gpt-6-luna",
	"gpt-6.2-astra",
	"grok-3",
	"grok-4.5",
	"grok-4.6-medium",
	"hy4",
	"hy4-flash",
	"k2-horizon-375b-a23b",
	"kimi-k3",
	"kimi-k3.1-pro",
	"laguna-xs-2.1",
	"longcat-2.5",
	"mai-thinking-1-latest",
	"mercury-2",
	"mercury-2.5",
	"mercury-3",
	"mimo-v2.6-flash",
	"mimo-v2.6-pro",
	"minimax-h3",
	"minimax-h3-max",
	"minimax-m2.7",
	"minimax-m3.1-flash",
	"mistral-code-latest",
	"mistral-large-4-1t-a52b",
	"mistral-small-2603",
	"muse-spark-1-3-xhigh",
	"nemotron-3-nano-omni-30b-a3b-reasoning",
	"nemotron-3-ultra-550b-a55b",
	"nemotron-3.5-bolt-e4b",
	"nemotron-3.5-lightning",
	"nemotron-3.5-lightning-30b-a3b",
	"nemotron-3.5-super-vl",
	"nemotron-3.5-super-vl-120b-a12b",
	"particle-1",
	"qwen3.5-omni-plus",
	"qwen3.5-plus",
	"qwen3.6-35b-a3b",
	"qwen3.6-plus",
	"qwen3.7-max",
	"qwen3.7-plus",
	"qwen3.8-27b",
	"qwen3.8-max",
	"qwen3.8-omni-flash",
	"qwen4-max",
	"sensenova-6.8-flash",
	"sensenova-6.8-flash-lite",
	"spark-x2.5",
	"step-5-preview",
}

type Manager struct {
	mu     sync.Mutex
	config Config
	ctx    context.Context
	cancel context.CancelFunc
	state  *runtimeState
}

type runtimeState struct {
	ctx       context.Context
	cancel    context.CancelFunc
	url       string
	password  string
	client    *http.Client
	relay     *http.Server
	stop      func() error
	done      chan struct{}
	log       *os.File
	closeOnce sync.Once
}

func New(config Config) *Manager {
	ctx, cancel := context.WithCancel(context.Background())
	return &Manager{config: config, ctx: ctx, cancel: cancel}
}

func (m *Manager) Do(ctx context.Context, method, path string, body []byte) (*http.Response, error) {
	parsed, err := url.ParseRequestURI(path)
	if err != nil || parsed.IsAbs() || parsed.Host != "" || !strings.HasPrefix(parsed.Path, "/api/") || strings.HasPrefix(path, "//") {
		return nil, errors.New("invalid agent runtime endpoint")
	}
	state, err := m.ensure(ctx)
	if err != nil {
		return nil, err
	}
	requestCtx, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(state.ctx, cancel)
	request, err := http.NewRequestWithContext(requestCtx, method, state.url+path, bytes.NewReader(body))
	if err != nil {
		stop()
		cancel()
		return nil, errors.New("could not create agent runtime request")
	}
	request.SetBasicAuth("opencode", state.password)
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := state.client.Do(request)
	if err != nil {
		stop()
		cancel()
		return nil, errors.New("agent runtime request failed")
	}
	response.Body = &responseBody{ReadCloser: response.Body, cancel: cancel, stop: stop}
	return response, nil
}

type responseBody struct {
	io.ReadCloser
	cancel context.CancelFunc
	stop   func() bool
}

func (body *responseBody) Close() error {
	err := body.ReadCloser.Close()
	body.stop()
	body.cancel()
	return err
}

func (m *Manager) ensure(ctx context.Context) (*runtimeState, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.ctx.Err() != nil {
		return nil, errors.New("agent runtime is closed")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if m.state != nil {
		select {
		case <-m.state.done:
			m.state.close()
			m.state = nil
		default:
			return m.state, nil
		}
	}
	state, err := m.start(ctx)
	if err != nil {
		return nil, err
	}
	m.state = state
	return state, nil
}

func (m *Manager) Close() error {
	m.cancel()
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.state != nil {
		m.state.close()
		m.state = nil
	}
	return nil
}

func (state *runtimeState) close() {
	state.closeOnce.Do(func() {
		state.cancel()
		if state.relay != nil {
			_ = state.relay.Close()
		}
		if state.stop != nil {
			_ = state.stop()
			<-state.done
		}
		if state.log != nil {
			_ = state.log.Close()
		}
		if state.client != nil {
			state.client.CloseIdleConnections()
		}
	})
}

func (m *Manager) start(caller context.Context) (_ *runtimeState, resultErr error) {
	if err := platformSupported(); err != nil {
		return nil, err
	}
	if m.config.Relay == nil || m.config.Directory == "" {
		return nil, errors.New("agent runtime is not configured")
	}
	directory, err := filepath.Abs(m.config.Directory)
	if err != nil {
		return nil, errors.New("invalid agent runtime directory")
	}
	if machine := os.Getenv("ProgramData"); machine != "" {
		if _, err := os.Stat(filepath.Join(machine, "opencode")); err == nil || !os.IsNotExist(err) {
			return nil, errors.New("machine OpenCode configuration prevents isolated agent startup")
		}
	}
	executable := m.config.Executable
	if executable == "" {
		executable, err = exec.LookPath("opencode")
		if err != nil {
			executable = filepath.Join(os.Getenv("USERPROFILE"), ".opencode", "bin", "opencode.exe")
		}
	}
	executable, err = filepath.Abs(executable)
	if err != nil {
		return nil, errors.New("invalid OpenCode executable")
	}
	startupCtx, cancelStartup := context.WithTimeout(m.ctx, 25*time.Second)
	stopCaller := context.AfterFunc(caller, cancelStartup)
	defer cancelStartup()
	defer stopCaller()
	version := exec.CommandContext(startupCtx, executable, "--version")
	hideCommand(version)
	version.Env = runtimeEnvironment(directory, "{}", "", "")
	if err := version.Run(); err != nil {
		return nil, errors.New("OpenCode executable is unavailable for the local agent")
	}
	for _, name := range []string{"home", "tmp", "config/opencode", "data", "cache", "state"} {
		if err := os.MkdirAll(filepath.Join(directory, name), 0700); err != nil {
			return nil, errors.New("could not create isolated agent storage")
		}
	}
	stateCtx, cancel := context.WithCancel(m.ctx)
	state := &runtimeState{ctx: stateCtx, cancel: cancel}
	defer func() {
		if resultErr != nil {
			state.close()
		}
	}()
	state.log, err = os.OpenFile(filepath.Join(directory, "runtime.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return nil, errors.New("could not open agent runtime log")
	}
	var secrets [64]byte
	if _, err := rand.Read(secrets[:]); err != nil {
		return nil, errors.New("could not generate agent credentials")
	}
	state.password = hex.EncodeToString(secrets[:32])
	relayKey := hex.EncodeToString(secrets[32:])
	relayListener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, errors.New("could not bind private agent relay")
	}
	state.relay = &http.Server{
		ReadHeaderTimeout: 5 * time.Second,
		Handler: http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			peer, _, err := net.SplitHostPort(request.RemoteAddr)
			ip := net.ParseIP(peer)
			header, bearer := strings.CutPrefix(request.Header.Get("Authorization"), "Bearer ")
			if err != nil || ip == nil || !ip.IsLoopback() || !bearer || len(request.Header.Values("Authorization")) != 1 || subtle.ConstantTimeCompare([]byte(header), []byte(relayKey)) != 1 || len(request.Header.Values("Origin")) != 0 {
				http.Error(writer, "unauthorized", http.StatusUnauthorized)
				return
			}
			if request.Method != http.MethodPost || request.URL.Path != "/v1/chat/completions" || request.URL.RawQuery != "" {
				http.NotFound(writer, request)
				return
			}
			request.Header.Del("Authorization")
			m.config.Relay.ServeHTTP(writer, request)
		}),
	}
	go func() { _ = state.relay.Serve(relayListener) }()
	runtimeListener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, errors.New("could not reserve agent runtime port")
	}
	port := runtimeListener.Addr().(*net.TCPAddr).Port
	_ = runtimeListener.Close()
	state.url = fmt.Sprintf("http://127.0.0.1:%d", port)
	config, err := common.Marshal(runtimeConfig("http://"+relayListener.Addr().String()+"/v1", claudeHomeExtensions()))
	if err != nil {
		return nil, errors.New("could not configure agent runtime")
	}
	command := exec.Command(executable, "serve", "--hostname", "127.0.0.1", "--port", fmt.Sprint(port))
	command.Dir = directory
	command.Stdout = state.log
	command.Stderr = state.log
	command.Env = runtimeEnvironment(directory, string(config), state.password, relayKey)
	state.done = make(chan struct{})
	state.stop, err = startProcess(command)
	if err != nil {
		return nil, err
	}
	go func() {
		_ = command.Wait()
		_ = state.stop()
		_ = state.relay.Close()
		close(state.done)
		state.cancel()
	}()
	state.client = &http.Client{
		Transport:     &http.Transport{Proxy: nil, DialContext: (&net.Dialer{Timeout: 5 * time.Second}).DialContext, ResponseHeaderTimeout: 15 * time.Second},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		probe, err := http.NewRequestWithContext(startupCtx, http.MethodGet, state.url+"/api/session", nil)
		if err != nil {
			return nil, errors.New("could not check agent runtime")
		}
		probe.SetBasicAuth("opencode", state.password)
		response, err := state.client.Do(probe)
		if err == nil {
			_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
			_ = response.Body.Close()
			if response.StatusCode == http.StatusOK {
				return state, nil
			}
		}
		select {
		case <-startupCtx.Done():
			return nil, errors.New("agent runtime startup cancelled or timed out")
		case <-state.done:
			return nil, errors.New("agent runtime exited during startup")
		case <-ticker.C:
		}
	}
}

func claudeHomeExtensions() claudeExtensions {
	home, err := os.UserHomeDir()
	if err != nil {
		return claudeExtensions{skills: []string{}, servers: map[string]any{}, commands: map[string]any{}}
	}
	return loadClaudeExtensions(home)
}

func runtimeConfig(baseURL string, ext claudeExtensions) map[string]any {
	models := make(map[string]any, len(Models))
	for _, model := range Models {
		models[model] = map[string]string{"modelID": model}
	}
	rules := []map[string]string{{"action": "*", "resource": "*", "effect": "ask"}}
	for _, action := range []string{"read", "glob", "grep", "external_directory"} {
		rules = append(rules, map[string]string{"action": action, "resource": "*", "effect": "allow"})
	}
	for _, action := range []string{"subagent", "webfetch", "websearch", "question"} {
		rules = append(rules, map[string]string{"action": action, "resource": "*", "effect": "deny"})
	}
	return map[string]any{
		"shell": filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
		"model": "playground/gpt-6.2-sol",
		"providers": map[string]any{"playground": map[string]any{
			"env": []string{"NEW_API_AGENT_RELAY_KEY"}, "package": "@opencode/ai/providers/openai-compatible",
			"settings": map[string]string{"baseURL": baseURL},
			"models":   models,
		}},
		"permissions": rules, "agents": map[string]any{"build": map[string]any{"permissions": rules}},
		"lsp": false, "mcp": map[string]any{"servers": map[string]any{}}, "skills": ext.skills, "commands": ext.commands, "plugins": []string{}, "update": "disable", "warming": false,
	}
}

func runtimeEnvironment(directory, config, password, relayKey string) []string {
	env := []string{}
	for _, key := range []string{"SystemRoot", "WINDIR", "COMSPEC", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PATH", "PATHEXT", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "LANG"} {
		if value, ok := os.LookupEnv(key); ok {
			env = append(env, key+"="+value)
		}
	}
	for key, value := range map[string]string{
		"XDG_CONFIG_HOME": filepath.Join(directory, "config"), "XDG_DATA_HOME": filepath.Join(directory, "data"),
		"XDG_CACHE_HOME": filepath.Join(directory, "cache"), "XDG_STATE_HOME": filepath.Join(directory, "state"),
		"OPENCODE_CONFIG_DIR": filepath.Join(directory, "config", "opencode"), "OPENCODE_CONFIG_CONTENT": config,
		"OPENCODE_DISABLE_MODELS_FETCH": "1", "OPENCODE_FILEWATCHER_DISABLE": "1",
		"OPENCODE_TEST_HOME": filepath.Join(directory, "home"), "OPENCODE_DB": filepath.Join(directory, "opencode.db"),
		"OPENCODE_PASSWORD": password, "NEW_API_AGENT_RELAY_KEY": relayKey,
		"TEMP": filepath.Join(directory, "tmp"), "TMP": filepath.Join(directory, "tmp"), "NO_PROXY": "127.0.0.1,localhost",
	} {
		env = append(env, key+"="+value)
	}
	return env
}
