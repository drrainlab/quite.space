package webui

import (
	"path/filepath"
	"testing"
)

func TestTalkConversation(t *testing.T) {
	runHarness(t, filepath.Join("webui", "talk.cjs"), "Talk inbox or grouping mismatch")
}
