// 설정 page: version label + the single "업데이트 확인" button, which walks
// through check -> download -> restart-and-install as the main process
// reports progress over 'update-status'.
(function (root) {
  const $ = (id) => document.getElementById(id);

  // How each status from the main process shows up: button text/enabled,
  // status line text/style, and which phase the next click acts on.
  const VIEWS = {
    checking: () => ({ phase: 'checking', button: '확인 중...', disabled: true, status: '' }),
    'not-available': () => ({ phase: 'idle', button: '업데이트 확인', status: '최신 버전입니다.' }),
    available: (p) => ({ phase: 'available', button: `v${p.version} 다운로드`, status: `새 버전 v${p.version}이 있습니다.`, kind: 'ready' }),
    downloading: (p) => ({ phase: 'downloading', button: `다운로드 중... ${p.percent}%`, disabled: true, status: `다운로드 중... ${p.percent}%` }),
    downloaded: () => ({ phase: 'downloaded', button: '재시작 후 설치', status: '다운로드 완료. 재시작하면 설치됩니다.', kind: 'ready' }),
    error: (p) => ({ phase: 'idle', button: '업데이트 확인', status: p.message || '업데이트 확인 중 오류가 발생했습니다.', kind: 'error' })
  };

  function initUpdatePanel(api) {
    const button = $('btnCheckUpdate');
    const statusEl = $('updateStatus');
    let phase = 'idle';

    function setStatus(text, kind) {
      statusEl.textContent = text || '';
      statusEl.className = 'update-status' + (kind ? ` ${kind}` : '');
    }

    api.getAppVersion().then((v) => { $('appVersion').textContent = `v${v}`; });

    api.onUpdateStatus((payload) => {
      const view = VIEWS[payload.status];
      if (!view) return;
      const v = view(payload);
      phase = v.phase;
      button.disabled = !!v.disabled;
      button.textContent = v.button;
      setStatus(v.status, v.kind);
    });

    button.addEventListener('click', async () => {
      if (phase === 'available') return api.downloadUpdate();
      if (phase === 'downloaded') return api.installUpdate();
      const result = await api.checkForUpdate();
      if (result && result.status === 'dev-mode') setStatus('개발 모드에서는 업데이트 확인을 지원하지 않습니다.');
    });
  }

  root.UllimUI = Object.assign(root.UllimUI || {}, { initUpdatePanel });
})(self);
