package webui

import (
	"path/filepath"
	"testing"
)

func TestTerminalWorkspaceBoundaries(t *testing.T) {
	runHarness(t, filepath.Join("webui", "terminal.cjs"),
		"workspace, audience or location lifecycle crossed a boundary")
}
