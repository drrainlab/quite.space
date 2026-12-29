package schemas

import (
	"errors"

	"github.com/drrainlab/quiet_places/protocol/codec"
	"github.com/drrainlab/quiet_places/protocol/manifest"
)

// SpaceAvatar carries {1: JPEG bytes}. An explicit zero-length byte string
// restores the default icon. Missing data must never act as a removal.
const SpaceAvatar = "space.avatar.v1"

func EncodeSpaceAvatar(photo []byte) ([]byte, error) {
	if len(photo) != 0 {
		if err := manifest.ValidateAvatarJPEG(photo); err != nil {
			return nil, err
		}
	}
	buf := codec.AppendMap(nil, 1)
	buf = codec.AppendUint(buf, 1)
	return codec.AppendBytes(buf, photo), nil
}

func DecodeSpaceAvatar(payload []byte) ([]byte, error) {
	d := codec.NewDecoder(payload)
	fields, err := d.ReadMapHeader()
	if err != nil {
		return nil, err
	}
	var photo []byte
	var found bool
	for {
		key, ok, err := fields.Next()
		if err != nil {
			return nil, err
		}
		if !ok {
			break
		}
		if key == 1 {
			photo, err = d.ReadBytes()
			found = true
		} else {
			err = d.SkipItem()
		}
		if err != nil {
			return nil, err
		}
	}
	if err := d.Done(); err != nil {
		return nil, err
	}
	if !found {
		return nil, errors.New("space avatar: missing image field")
	}
	if len(photo) != 0 {
		if err := manifest.ValidateAvatarJPEG(photo); err != nil {
			return nil, err
		}
	}
	return photo, nil
}

func init() {
	Register(SpaceAvatar, func(payload []byte) error {
		_, err := DecodeSpaceAvatar(payload)
		return err
	})
}
