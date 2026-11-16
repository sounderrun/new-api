//go:build !windows

package localagent

import (
	"errors"
	"os/exec"
)

func platformSupported() error { return errors.New("local agent runtime currently requires Windows") }

func hideCommand(*exec.Cmd) {}

func startProcess(*exec.Cmd) (func() error, error) { return nil, platformSupported() }
