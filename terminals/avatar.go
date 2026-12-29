package terminals

import (
	"log"
	"time"

	"github.com/drrainlab/quiet_places/protocol/schemas"
)

func (p *Participant) PublishSpaceAvatar(s *Space, photo []byte) error {
	payload, err := schemas.EncodeSpaceAvatar(photo)
	if err != nil {
		return err
	}
	_, err = p.Emit(s, schemas.SpaceAvatar, payload, p.DefaultAuthorship(), uint64(time.Now().Unix()))
	return err
}

// ShareCurrentAvatar republishes just the current image after admitting a
// member who cannot read the previous epochs.
func (p *Participant) ShareCurrentAvatar(s *Space) {
	photo := s.State.SpaceAvatar()
	if len(photo) == 0 {
		return
	}
	if _, ch := s.Character(); ch.Memory != "private_history" {
		return
	}
	// The membership change is committed. A failed thumbnail write must
	// never invalidate the invitation or consume another pass on retry.
	if err := p.PublishSpaceAvatar(s, photo); err != nil {
		log.Printf("could not republish space avatar for new member: %v", err)
	}
}
