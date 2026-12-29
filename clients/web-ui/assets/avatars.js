// Keep photos scoped to the open space. A manifest seen in one room is
// never used to fill in missing information in another room.
let avatarSpace = null;
let avatarPhotos = new Map();

function memberAvatar(principal, size) {
  const photo = principal === status?.principal_id
    ? status.avatar
    : avatarSpace === current && avatarPhotos.get(principal);
  return profileAvatar(principal, photo, size);
}

function updateAvatars(spaceId, members) {
  const photos = new Map();
  for (const m of members) {
    if (m.kind === 'human' && m.avatar) photos.set(m.principal, m.avatar);
  }
  if (status?.principal_id) photos.set(status.principal_id, status.avatar || '');
  const changed = new Set([...photos.keys(), ...avatarPhotos.keys()]);
  for (const id of changed) {
    if (avatarPhotos.get(id) === photos.get(id)) changed.delete(id);
  }
  const switched = avatarSpace !== spaceId;
  avatarSpace = spaceId;
  avatarPhotos = photos;
  if (!switched && !changed.size) return;
  // A new manifest need not change a single message. Patch only the
  // avatar so a playing recording and scroll position survive the change.
  for (const el of document.querySelectorAll('[data-avatar-id]')) {
    if (switched || changed.has(el.dataset.avatarId)) {
      el.innerHTML = memberAvatar(el.dataset.avatarId, el.classList.contains('msg-av') ? 32 : 18);
    }
  }
}

async function avatarThumbnail(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error('Unsupported image');
  }
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    const crop = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    // Re-encode just the centre crop, discarding the original file and EXIF.
    for (const side of [96, 80, 64]) {
      canvas.width = canvas.height = side;
      ctx.fillStyle = '#181d24';
      ctx.fillRect(0, 0, side, side);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (img.naturalWidth - crop) / 2, (img.naturalHeight - crop) / 2,
        crop, crop, 0, 0, side, side);
      for (const quality of [0.85, 0.7, 0.5, 0.3]) {
        const data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
        if (data && atob(data).length <= 4096) return data;
      }
    }
    throw new Error('Image too large');
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

// A draft belongs to one opening of a dialog. Binding the target at open
// time prevents a delayed file read or save from editing another space.
function createAvatarEditor(prefix) {
  const element = suffix => document.getElementById(prefix + suffix);
  const file = element('File');
  const choose = element('Choose');
  const remove = element('Remove');
  const save = element('Save');
  const cancel = element('Cancel');
  const close = element('Close');
  const error = element('Error');
  let target;
  let draft;

  function preview(photo) {
    draft = photo;
    error.textContent = '';
    target.render(photo ?? target.photo);
    element('Confirm').hidden = photo === null;
    remove.hidden = !target.photo || photo !== null;
    choose.hidden = photo !== null;
    if (close) close.hidden = photo !== null;
  }

  function reset(options) {
    target = options;
    choose.disabled = remove.disabled = false;
    save.disabled = cancel.disabled = false;
    preview(null);
  }

  choose.addEventListener('click', () => file.click());
  remove.addEventListener('click', () => preview(''));
  cancel.addEventListener('click', () => preview(null));
  file.addEventListener('change', async () => {
    const image = file.files[0];
    file.value = '';
    if (!image) return;
    const opened = target;
    choose.disabled = remove.disabled = true;
    try {
      const photo = await avatarThumbnail(image);
      if (target === opened) preview(photo);
    } catch {
      if (target === opened) error.textContent = t('ui.avatar.invalid');
    } finally {
      if (target === opened) choose.disabled = remove.disabled = false;
    }
  });
  save.addEventListener('click', async () => {
    if (draft === null || save.disabled) return;
    const opened = target;
    const photo = draft;
    save.disabled = cancel.disabled = true;
    try {
      const res = await api(opened.path, {
        method: 'PUT', body: JSON.stringify({ avatar: photo }),
      });
      if (target === opened) {
        target.photo = photo;
        preview(null);
        target.saved(res);
      }
      refresh();
      if (res.warning) alert(res.warning);
    } catch (err) {
      if (target === opened) error.textContent = err.message;
    } finally {
      if (target === opened) save.disabled = cancel.disabled = false;
    }
  });
  return { reset };
}

const avatarEditor = createAvatarEditor('avatar');
const spaceAvatarEditor = createAvatarEditor('spaceAvatar');

function openSpaceAvatar() {
  const sp = currentSpace();
  if (!sp?.owned || !sp.can_write) return;
  const dialog = document.getElementById('dlgSpaceAvatar');
  document.getElementById('spaceAvatarName').textContent = spaceName(sp);
  spaceAvatarEditor.reset({
    photo: sp.avatar,
    path: `/api/spaces/${sp.id}/avatar`,
    render(photo) {
      document.getElementById('spaceAvatarPreview').innerHTML =
        spaceAvatarSVG({ ...sp, avatar: photo }, photo || sp.peer_principal ? 96 : 60);
    },
    saved() { dialog.close(); },
  });
  dialog.showModal();
}

document.getElementById('spaceAvatarBtn').addEventListener('click', openSpaceAvatar);
document.getElementById('spaceAvatarClose').addEventListener('click', () => {
  document.getElementById('dlgSpaceAvatar').close();
});
