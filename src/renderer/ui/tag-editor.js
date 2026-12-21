// ID3 tag editor modal (§4.20). mp3-only — node-id3 in the main process only
// speaks ID3v2, the mp3 tag format. Other formats still open the modal with
// the fields disabled, so it's obvious *why* nothing can be saved.
(function (root) {
  const { extOf } = root.UllimLib;
  const $ = (id) => document.getElementById(id);

  // `onSaved(track)` runs after a successful write so the caller can re-read tags.
  function createTagEditor({ writeMetadata, onSaved }) {
    const modal = $('editTagsModal');
    const note = $('editModalNote');
    const saveBtn = $('editSave');
    const fields = { title: $('editTitle'), artist: $('editArtist'), album: $('editAlbum'), year: $('editYear') };
    let editing = null;

    function setNote(text, isError) {
      note.textContent = text;
      note.classList.toggle('error', isError);
    }

    function open(track) {
      editing = track;
      const meta = track.meta || {};
      for (const [key, input] of Object.entries(fields)) input.value = meta[key] ? String(meta[key]) : '';

      const isMp3 = extOf(track.name) === 'mp3';
      setNote(isMp3 ? 'mp3 파일의 ID3 태그만 수정할 수 있어요.' : '이 파일 형식은 태그 수정을 지원하지 않아요 (mp3만 가능).', !isMp3);
      [...Object.values(fields), saveBtn].forEach((el) => { el.disabled = !isMp3; });

      modal.hidden = false;
      if (isMp3) fields.title.focus();
    }

    function close() {
      modal.hidden = true;
      editing = null;
    }

    async function save() {
      if (!editing) return;
      const track = editing;
      const tags = Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value.trim()]));

      saveBtn.disabled = true;
      saveBtn.textContent = '저장 중...';
      let result;
      try {
        result = await writeMetadata({ path: track.path, tags });
      } catch (e) {
        result = { error: e && e.message };
      }
      saveBtn.disabled = false;
      saveBtn.textContent = '저장';

      if (!result || result.error) {
        setNote((result && result.error) || '태그 저장에 실패했습니다', true);
        return;
      }
      close();
      await onSaved(track);
    }

    $('editCancel').addEventListener('click', close);
    saveBtn.addEventListener('click', save);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter' && !saveBtn.disabled) save();
    });

    return { open };
  }

  root.UllimUI = Object.assign(root.UllimUI || {}, { createTagEditor });
})(self);
