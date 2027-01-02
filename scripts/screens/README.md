# Screenshot stand

These scripts capture the original desktop and phone examples in
[`docs/screens/`](../../docs/screens/). They do not generate the newer
Field Tapes series in the project README.

The [Field Tapes](../../docs/screens/field-tapes/) gallery uses real captures
of the web client at phone widths with fictional profiles and spaces.
The radio peer is a second node on `terminal meshhub`, the readings come
from the built-in greenhouse simulator, and the map uses fictional positions.
The wide shots combine crops of these screens with AI-generated VHS artwork.
The illustrated devices are not hardware photos.

The [Talk animation](../../docs/screens/field-tapes/talk-in-motion.gif) is
an exception: it is a silent, accelerated capture of the English
[interactive demo](https://quite.space/#demo). The web animation recreates
the Talk layout and the six default reactions from `pine-vibes.v1`.
It uses fictional conversations and readings, not a connected client.

## Original examples

```sh
go build -o ~/.quiet-stand/qp-terminal ./cmd/terminal
mkdir -p ~/.quiet-stand/{fa,fb,shots}
QP_PASSPHRASE=fa-pass-long-enough ~/.quiet-stand/qp-terminal ui --data ~/.quiet-stand/fa --port 8501 --no-browser --token fatok &
QP_PASSPHRASE=fb-pass-long-enough ~/.quiet-stand/qp-terminal ui --data ~/.quiet-stand/fb --port 8502 --no-browser --token fbtok &
python3 scripts/screens/mkstand.py        # once: the space, the people, the conversation
node scripts/screens/shoot.mjs            # Node 22+, Google Chrome; writes ~/.quiet-stand/shots/*.png
for f in ~/.quiet-stand/shots/*.png; do cwebp -q 86 "$f" -o "docs/screens/$(basename "${f%.png}").webp"; done
```

`shoot.mjs` drives Chrome over the DevTools protocol with no dependencies
(Node 22 ships `WebSocket` and `fetch`). The posts, the article and the map
come from the public demo spaces, which the stand's first node has to have
opened once from **discover** (Field — demo). The stand lives in the home
directory on purpose: a fixture kept in /tmp lost its keys to the OS's
three-day sweep.
