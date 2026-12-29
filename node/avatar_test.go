package node

import (
	"bytes"
	"image"
	"image/jpeg"
	"testing"

	"github.com/drrainlab/quiet_places/protocol/id"
	"github.com/drrainlab/quiet_places/protocol/manifest"
)

func TestAvatarAcrossRelayRenameRestartAndRemoval(t *testing.T) {
	dir := t.TempDir()
	alice := openRuntime(t, dir, "Alice")
	defer func() { alice.Close() }()
	bob := openRuntime(t, t.TempDir(), "Bob")
	defer bob.Close()

	var photo bytes.Buffer
	if err := jpeg.Encode(&photo, image.NewRGBA(image.Rect(0, 0, 96, 96)), nil); err != nil {
		t.Fatal(err)
	}
	tid := pairWithHistory(t, alice, bob, "Studio", func(id.TerminalID) {
		if err := alice.SetAvatar(photo.Bytes()); err != nil {
			t.Fatal(err)
		}
		if err := alice.SetName("Al"); err != nil {
			t.Fatal(err)
		}
	})
	cards, err := bob.Members(tid)
	if err != nil {
		t.Fatal(err)
	}
	row := spaceResp{Dyad: true}
	row.projectPeople(cards, bob.PrincipalID)
	if row.PeerPrincipal != alice.PrincipalID.Hex() || !bytes.Equal(row.PeerAvatar, photo.Bytes()) {
		t.Fatal("remote conversation did not receive the signed avatar")
	}
	alice.Close()
	alice = openRuntime(t, dir, "")
	if alice.DisplayName() != "Al" || !bytes.Equal(alice.avatarJPEG(), photo.Bytes()) {
		t.Fatal("profile did not survive restart")
	}
	if err := alice.SetAvatar(nil); err != nil {
		t.Fatal(err)
	}
	cards, err = alice.Members(tid)
	if err != nil {
		t.Fatal(err)
	}
	for _, card := range cards {
		if card.Principal == alice.PrincipalID && len(card.AvatarJPEG) != 0 {
			t.Fatal("member card still has the previous photo")
		}
	}
}

func TestInvalidAvatarLeavesProfileIntact(t *testing.T) {
	rt := openRuntime(t, t.TempDir(), "")
	defer rt.Close()
	original := rt.Self.ManifestFrame
	var wide bytes.Buffer
	if err := jpeg.Encode(&wide, image.NewRGBA(image.Rect(0, 0, 97, 97)), nil); err != nil {
		t.Fatal(err)
	}
	for _, bad := range [][]byte{wide.Bytes(), []byte("not JPEG"), make([]byte, manifest.MaxAvatarBytes+1)} {
		if rt.SetAvatar(bad) == nil || !bytes.Equal(original, rt.Self.ManifestFrame) {
			t.Fatal("invalid image accepted or profile changed")
		}
	}
}
