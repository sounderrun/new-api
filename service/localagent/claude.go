package localagent

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// ClaudePlugin is an enabled Claude Code plugin whose skills, commands and MCP
// servers are loaded into the agent runtime.
type ClaudePlugin struct {
	Name        string   `json:"name"`
	Marketplace string   `json:"marketplace"`
	Version     string   `json:"version"`
	Path        string   `json:"path"`
	Skills      int      `json:"skills"`
	Commands    []string `json:"commands"`
	MCP         []string `json:"mcp"`
}

type claudeExtensions struct {
	skills   []string
	servers  map[string]any
	commands map[string]any
	plugins  []ClaudePlugin
}

type claudeMCPServer struct {
	Type    string            `json:"type"`
	Command string            `json:"command"`
	Args    []string          `json:"args"`
	Env     map[string]string `json:"env"`
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
}

// ClaudePlugins lists the enabled Claude Code plugins of the current user.
func ClaudePlugins() []ClaudePlugin {
	home, err := os.UserHomeDir()
	if err != nil {
		return []ClaudePlugin{}
	}
	return loadClaudeExtensions(home).plugins
}

// loadClaudeExtensions reads the user's Claude Code skills, commands, MCP
// servers and enabled plugins and converts them to OpenCode configuration.
func loadClaudeExtensions(home string) claudeExtensions {
	ext := claudeExtensions{skills: []string{}, servers: map[string]any{}, commands: map[string]any{}, plugins: []ClaudePlugin{}}
	claude := filepath.Join(home, ".claude")
	for _, dir := range []string{filepath.Join(claude, "skills"), filepath.Join(home, ".agents", "skills")} {
		if isDir(dir) {
			ext.skills = append(ext.skills, filepath.ToSlash(dir))
		}
	}
	addClaudeCommands(ext.commands, filepath.Join(claude, "commands"), "")
	var user struct {
		MCPServers map[string]claudeMCPServer `json:"mcpServers"`
	}
	readJSONFile(filepath.Join(home, ".claude.json"), &user)
	for name, server := range user.MCPServers {
		if config := server.opencode(""); config != nil {
			ext.servers[name] = config
		}
	}

	var settings struct {
		EnabledPlugins map[string]bool `json:"enabledPlugins"`
	}
	var installed struct {
		Plugins map[string][]struct {
			InstallPath string `json:"installPath"`
			Version     string `json:"version"`
		} `json:"plugins"`
	}
	readJSONFile(filepath.Join(claude, "settings.json"), &settings)
	readJSONFile(filepath.Join(claude, "plugins", "installed_plugins.json"), &installed)
	keys := make([]string, 0, len(settings.EnabledPlugins))
	for key, enabled := range settings.EnabledPlugins {
		if enabled {
			keys = append(keys, key)
		}
	}
	sort.Strings(keys)
	for _, key := range keys {
		installs := installed.Plugins[key]
		if len(installs) == 0 || !isDir(installs[0].InstallPath) {
			continue
		}
		root := installs[0].InstallPath
		name, marketplace, _ := strings.Cut(key, "@")
		plugin := ClaudePlugin{Name: name, Marketplace: marketplace, Version: installs[0].Version, Path: root, MCP: []string{}}
		if skills := filepath.Join(root, "skills"); isDir(skills) {
			ext.skills = append(ext.skills, filepath.ToSlash(skills))
			matches, _ := filepath.Glob(filepath.Join(skills, "*", "SKILL.md"))
			plugin.Skills = len(matches)
		}
		plugin.Commands = addClaudeCommands(ext.commands, filepath.Join(root, "commands"), name+":")
		for serverName, server := range pluginMCPServers(root) {
			if config := server.opencode(root); config != nil {
				ext.servers[serverName] = config
				plugin.MCP = append(plugin.MCP, serverName)
			}
		}
		sort.Strings(plugin.MCP)
		ext.plugins = append(ext.plugins, plugin)
	}
	return ext
}

func pluginMCPServers(root string) map[string]claudeMCPServer {
	var wrapped struct {
		MCPServers map[string]claudeMCPServer `json:"mcpServers"`
	}
	if readJSONFile(filepath.Join(root, ".mcp.json"), &wrapped) && len(wrapped.MCPServers) > 0 {
		return wrapped.MCPServers
	}
	direct := map[string]claudeMCPServer{}
	if readJSONFile(filepath.Join(root, ".mcp.json"), &direct) && len(direct) > 0 {
		return direct
	}
	var manifest struct {
		MCPServers any `json:"mcpServers"`
	}
	readJSONFile(filepath.Join(root, ".claude-plugin", "plugin.json"), &manifest)
	switch value := manifest.MCPServers.(type) {
	case string:
		servers := map[string]claudeMCPServer{}
		readJSONFile(filepath.Join(root, value), &wrapped)
		for name, server := range wrapped.MCPServers {
			servers[name] = server
		}
		return servers
	case map[string]any:
		raw, err := common.Marshal(value)
		servers := map[string]claudeMCPServer{}
		if err == nil && common.Unmarshal(raw, &servers) == nil {
			return servers
		}
	}
	return nil
}

var windowsAbsolutePath = regexp.MustCompile(`^[A-Za-z]:\\`)

func (s claudeMCPServer) opencode(root string) map[string]any {
	expand := func(value string) string {
		value = os.Expand(value, func(key string) string {
			name, fallback, _ := strings.Cut(key, ":-")
			if name == "CLAUDE_PLUGIN_ROOT" {
				return root
			}
			if found, ok := os.LookupEnv(name); ok {
				return found
			}
			return fallback
		})
		// OpenCode drops backslashes when it spawns a Windows command line.
		if windowsAbsolutePath.MatchString(value) {
			value = strings.ReplaceAll(value, `\`, "/")
		}
		return value
	}
	expandMap := func(values map[string]string) map[string]string {
		result := map[string]string{}
		for key, value := range values {
			result[key] = expand(value)
		}
		return result
	}
	if s.URL != "" {
		config := map[string]any{"type": "remote", "url": expand(s.URL)}
		if len(s.Headers) > 0 {
			config["headers"] = expandMap(s.Headers)
		}
		return config
	}
	if s.Command == "" {
		return nil
	}
	command := []string{expand(s.Command)}
	for _, arg := range s.Args {
		command = append(command, expand(arg))
	}
	config := map[string]any{"type": "local", "command": command}
	if len(s.Env) > 0 {
		config["environment"] = expandMap(s.Env)
	}
	return config
}

// addClaudeCommands converts Claude Code markdown commands under dir to
// OpenCode commands and returns their names.
func addClaudeCommands(commands map[string]any, dir, prefix string) []string {
	names := []string{}
	_ = filepath.WalkDir(dir, func(path string, entry os.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.EqualFold(filepath.Ext(path), ".md") {
			return nil
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return nil
		}
		relative, _ := filepath.Rel(dir, strings.TrimSuffix(path, filepath.Ext(path)))
		name := prefix + strings.ReplaceAll(filepath.ToSlash(relative), "/", ":")
		description, template := splitFrontmatter(strings.ReplaceAll(string(raw), "\r\n", "\n"))
		if strings.TrimSpace(template) == "" {
			return nil
		}
		command := map[string]any{"template": template}
		if description != "" {
			command["description"] = description
		}
		commands[name] = command
		names = append(names, name)
		return nil
	})
	sort.Strings(names)
	return names
}

func splitFrontmatter(content string) (description, body string) {
	rest, ok := strings.CutPrefix(content, "---\n")
	if !ok {
		return "", content
	}
	header, body, ok := strings.Cut(rest, "\n---")
	if !ok {
		return "", content
	}
	body = strings.TrimPrefix(strings.TrimLeft(body, "-"), "\n")
	for _, line := range strings.Split(header, "\n") {
		if value, found := strings.CutPrefix(line, "description:"); found {
			description = strings.Trim(strings.TrimSpace(value), `"'`)
		}
	}
	return description, body
}

func readJSONFile(path string, target any) bool {
	raw, err := os.ReadFile(path)
	return err == nil && common.Unmarshal(raw, target) == nil
}

func isDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}
