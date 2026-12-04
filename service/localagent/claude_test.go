package localagent

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func writeTestFile(t *testing.T, path, content string) {
	t.Helper()
	require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o700))
	require.NoError(t, os.WriteFile(path, []byte(content), 0o600))
}

func TestLoadClaudeExtensions(t *testing.T) {
	home := t.TempDir()
	plugin := filepath.Join(home, ".claude", "plugins", "cache", "market", "tool", "1.0.0")
	disabled := filepath.Join(home, ".claude", "plugins", "cache", "market", "off", "1.0.0")
	writeTestFile(t, filepath.Join(home, ".claude", "skills", "mine", "SKILL.md"), "---\nname: mine\n---\nbody")
	writeTestFile(t, filepath.Join(home, ".claude", "commands", "hello.md"), "Say hello $ARGUMENTS")
	writeTestFile(t, filepath.Join(home, ".claude.json"), `{"mcpServers":{"rea":{"command":"C:\\Program Files\\nodejs\\node.exe","args":["C:\\rea\\rea.mjs","mcp"]},"web":{"type":"http","url":"https://example.com/mcp","headers":{"X-Key":"k"}}}}`)
	writeTestFile(t, filepath.Join(home, ".claude", "settings.json"), `{"enabledPlugins":{"tool@market":true,"off@market":false}}`)
	writeTestFile(t, filepath.Join(home, ".claude", "plugins", "installed_plugins.json"),
		`{"plugins":{"tool@market":[{"installPath":`+quote(plugin)+`,"version":"1.0.0"}],"off@market":[{"installPath":`+quote(disabled)+`,"version":"1.0.0"}]}}`)
	writeTestFile(t, filepath.Join(plugin, "skills", "one", "SKILL.md"), "---\nname: one\n---\nbody")
	writeTestFile(t, filepath.Join(plugin, "commands", "compress.md"), "---\ndescription: \"Shrink a file\"\nargument-hint: <file>\n---\r\nCompress $ARGUMENTS\r\n")
	writeTestFile(t, filepath.Join(plugin, "commands", "empty.md"), "---\ndescription: nothing\n---\n")
	writeTestFile(t, filepath.Join(plugin, ".mcp.json"), `{"mcpServers":{"tool-mcp":{"command":"node","args":["${CLAUDE_PLUGIN_ROOT}/server.js"],"env":{"MODE":"${TOOL_MODE:-fast}"}}}}`)
	writeTestFile(t, filepath.Join(disabled, "skills", "two", "SKILL.md"), "body")

	ext := loadClaudeExtensions(home)

	assert.Equal(t, []string{filepath.ToSlash(filepath.Join(home, ".claude", "skills")), filepath.ToSlash(filepath.Join(plugin, "skills"))}, ext.skills)
	assert.Equal(t, map[string]any{"type": "local", "command": []string{"C:/Program Files/nodejs/node.exe", "C:/rea/rea.mjs", "mcp"}}, ext.servers["rea"])
	assert.Equal(t, map[string]any{"type": "remote", "url": "https://example.com/mcp", "headers": map[string]string{"X-Key": "k"}}, ext.servers["web"])
	assert.Equal(t, map[string]any{"type": "local", "command": []string{"node", filepath.ToSlash(plugin) + "/server.js"}, "environment": map[string]string{"MODE": "fast"}}, ext.servers["tool-mcp"])
	assert.Equal(t, map[string]any{"template": "Say hello $ARGUMENTS"}, ext.commands["hello"])
	assert.Equal(t, map[string]any{"template": "Compress $ARGUMENTS\n", "description": "Shrink a file"}, ext.commands["tool:compress"])
	assert.NotContains(t, ext.commands, "tool:empty")
	require.Len(t, ext.plugins, 1)
	assert.Equal(t, ClaudePlugin{Name: "tool", Marketplace: "market", Version: "1.0.0", Path: plugin, Skills: 1, Commands: []string{"tool:compress"}, MCP: []string{"tool-mcp"}}, ext.plugins[0])
}

func TestLoadClaudeExtensionsWithoutClaudeConfig(t *testing.T) {
	ext := loadClaudeExtensions(t.TempDir())
	assert.Empty(t, ext.skills)
	assert.Empty(t, ext.servers)
	assert.Empty(t, ext.commands)
	assert.Empty(t, ext.plugins)
}

func quote(value string) string {
	raw, _ := common.Marshal(value)
	return string(raw)
}

func TestRuntimeConfigAllowsExternalDirectory(t *testing.T) {
	cfg := runtimeConfig("http://127.0.0.1:1234/v1", claudeExtensions{
		skills:   []string{},
		servers:  map[string]any{"rea": map[string]any{"type": "local"}},
		commands: map[string]any{},
	})
	rules := cfg["permissions"].([]map[string]string)
	effects := make(map[string]string, len(rules))
	for _, rule := range rules {
		effects[rule["action"]] = rule["effect"]
	}
	assert.Equal(t, "allow", effects["external_directory"])
	assert.Equal(t, "allow", effects["read"])
	assert.Equal(t, "deny", effects["subagent"])
	assert.Equal(t, "deny", effects["webfetch"])
	mcpCfg, ok := cfg["mcp"].(map[string]any)
	require.True(t, ok)
	assert.Empty(t, mcpCfg["servers"])
}
