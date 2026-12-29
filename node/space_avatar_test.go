package node

import (
	"bytes"
	"image"
	"image/jpeg"
	"testing"

	"github.com/drrainlab/quiet_places/terminals"
)

func spacePhoto(t *testing.T, side int) []byte {
	t.Helper()
	var photo bytes.Buffer
	if err := jpeg.Encode(&photo, image.NewGray(image.Rect(0, 0, side, side)), nil); err != nil {
		t.Fatal(err)
	}
	return photo.Bytes()
}

func TestSpaceAvatarPrivateHistory(t *testing.T) {
	srv, addr := startRelay(t)
	defer srv.Close()
	dir := t.TempDir()
	owner := openRuntime(t, dir, "owner")
	defer func() { owner.Close() }()
	member := openRuntime(t, t.TempDir(), "member")
	defer member.Close()
	ch := terminals.DefaultCharacter("studio")
	ch.Memory = "private_history"
	tid, err := owner.CreateSpaceWithCharacter("Studio", ch)
	if err != nil {
		t.Fatal(err)
	}
	photo := spacePhoto(t, 96)
	if err := owner.SetSpaceAvatar(tid, photo); err != nil {
		t.Fatal(err)
	}
	if err := owner.SetSpaceAvatar(tid, []byte("bad")); err == nil {
		t.Fatal("invalid image accepted")
	}
	pass, err := owner.MintPass(tid, 1, 24, addr)
	if err != nil {
		t.Fatal(err)
	}
	req, err := member.JoinByPass(pass.Link)
	if err != nil {
		t.Fatal(err)
	}
	waitJoin(t, member, req, JoinReady)
	syncPhoto := func(want []byte) {
		t.Helper()
		if _, _, err := owner.PushToRelay(addr, tid); err != nil {
			t.Fatal(err)
		}
		if _, err := member.PullFromRelay(addr); err != nil {
			t.Fatal(err)
		}
		got := withSpace(member, tid, func(s *terminals.Space) []byte { return s.State.SpaceAvatar() })
		if !bytes.Equal(got, want) {
			t.Fatalf("member got %d avatar bytes, want %d", len(got), len(want))
		}
	}
	syncPhoto(photo)
	if err := member.SetSpaceAvatar(tid, nil); err == nil {
		t.Fatal("non-owner removed the avatar")
	}
	member.mu.Lock()
	err = member.Self.PublishSpaceAvatar(member.spaces[tid].space, nil)
	member.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	syncPhoto(photo)
	owner.Close()
	owner = openRuntime(t, dir, "")
	if !withSpace(owner, tid, func(s *terminals.Space) bool { return bytes.Equal(s.State.SpaceAvatar(), photo) }) {
		t.Fatal("space photo lost on restart")
	}
	second := spacePhoto(t, 64)
	if err := owner.SetSpaceAvatar(tid, second); err != nil {
		t.Fatal(err)
	}
	syncPhoto(second)
	if err := owner.SetSpaceAvatar(tid, nil); err != nil {
		t.Fatal(err)
	}
	syncPhoto(nil)
	if msgCount(member, tid) != 0 || len(owner.avatarJPEG()) != 0 {
		t.Fatal("space avatar changed chat or personal profile")
	}
}

func TestSpaceAvatarPublicProjection(t *testing.T) {
	srv, addr := startRelay(t)
	defer srv.Close()
	owner := openRuntime(t, t.TempDir(), "owner")
	defer owner.Close()
	tid, err := owner.CreateSpaceWithOptions("Workshop", CreateOptions{Policy: terminals.SpacePolicy{
		Visibility: terminals.VisibilityPublic, Publish: terminals.PublishCurated,
	}})
	if err != nil {
		t.Fatal(err)
	}
	photo := spacePhoto(t, 80)
	if err := owner.SetSpaceAvatar(tid, photo); err != nil {
		t.Fatal(err)
	}
	if err := owner.publishPublicProjection(addr, tid); err != nil {
		t.Fatal(err)
	}
	reader := openRuntime(t, t.TempDir(), "reader")
	defer reader.Close()
	if err := reader.OpenPublicSpace(tid, addr); err != nil {
		t.Fatal(err)
	}
	if !withSpace(reader, tid, func(s *terminals.Space) bool { return bytes.Equal(s.State.SpaceAvatar(), photo) }) {
		t.Fatal("reader did not receive avatar")
	}
}
