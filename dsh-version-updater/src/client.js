// Browser half. The generated client.js is built from this file plus the
// locale files and src/style.css. All Host interaction goes through the
// plugin's owner-only GET routes; this page never writes the profile.
window.__ModuleLoader__.load({
  id: '@local/dsh-version-updater',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'dsh.version.updater';
    const DASH = '\u2014';
    const BASE = 'api/dsh-version-updater';
    /*__LOCALES__*/
    /*__CSS__*/

    const busyStatuses = new Set(['checking', 'downloading', 'verifying']);

    function transportFetch(path, init) {
      const transport = typeof window === 'object' ? window.__DSH_TRANSPORT__ : undefined;
      const impl = typeof transport?.fetch === 'function'
        ? transport.fetch.bind(transport)
        : globalThis.fetch?.bind(globalThis);
      if (typeof impl !== 'function') throw new Error('当前 Host 不支持页面请求');
      return impl(path, { credentials: 'same-origin', cache: 'no-store', ...init });
    }

    function dateText(value) {
      if (typeof value !== 'string' || value.length < 10) return DASH;
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? value.slice(0, 10) : date.toLocaleDateString();
    }

    function clockText(time) {
      const date = new Date(Number(time));
      return Number.isFinite(Number(time)) && !Number.isNaN(date.getTime()) ? date.toLocaleString() : DASH;
    }

    function noteText(t, note) {
      const known = [
        'github-rate-limited', 'github-unavailable',
        'npm-rate-limited', 'npm-unavailable',
        'stable-feed-unavailable', 'nightly-feed-unavailable',
        'develop-feed-unavailable',
        'stable-feed-invalid', 'nightly-feed-invalid', 'develop-feed-invalid', 'prerelease-only',
        'installer-missing',
      ];
      return known.includes(note) ? t(`note.${note}`) : String(note);
    }

    function hoursText(t, hours) {
      return t('hours').replace('{n}', String(hours));
    }

    function errorText(t, error) {
      if (!error || typeof error !== 'object') return t('error.unknown');
      const code = typeof error.code === 'string' ? error.code : 'unknown';
      const label = t(`error.${code}`);
      const known = label !== `error.${code}`;
      const base = known ? label : t('error.unknown');
      return typeof error.message === 'string' && error.message !== '' ? `${base}：${error.message}` : base;
    }

    function VersionMark({ size = 16, active = false }) {
      const stroke = active ? 'var(--dsw-alias-brand-primary)' : 'currentColor';
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        'aria-hidden': true, focusable: 'false',
      },
        h('path', {
          d: 'M19.5 12a7.5 7.5 0 1 1-2.5-5.6', stroke, strokeWidth: 1.8,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M17.2 3.4v4.6h-4.6', stroke, strokeWidth: 1.8,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M12 9.2v6.4m-2.6-2.4L12 15.8l2.6-2.6', stroke, strokeWidth: 1.8,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', { d: 'M8.8 19.4h6.4', stroke, strokeWidth: 1.8, strokeLinecap: 'round' }));
    }

    function cell(label, value) {
      return h('div', { className: 'vu-cell' },
        h('span', { className: 'vu-cell-label' }, label),
        h('b', { className: 'vu-cell-value' }, value));
    }

    function VersionUpdater({ t, form, useTheme }) {
      const subscribe = React.useCallback(listener => form.subscribe(listener), [form]);
      const getSnapshot = React.useCallback(() => form.getSnapshot(), [form]);
      const snapshot = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      const value = snapshot && typeof snapshot.value === 'object' && snapshot.value !== null ? snapshot.value : {};
      const scheme = useTheme(theme => theme?.active?.colorScheme ?? 'light');

      const [state, setState] = React.useState({ status: 'idle' });
      const [pending, setPending] = React.useState(null);
      // Store a locale key plus an optional detail instead of rendered text, so
      // a re-render with a new locale binding never re-runs the load effect.
      const [message, setMessage] = React.useState(null);
      const [dirDraft, setDirDraft] = React.useState(null);

      const request = React.useCallback(async path => {
        const response = await transportFetch(path);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        if (body && typeof body.error === 'string') throw new Error(body.error);
        return body;
      }, []);

      // Load once on mount. The slot may hand a fresh `t` on every render, so
      // depending on it here would refetch the Host state on every paint.
      const loaded = React.useRef(false);
      const enrichTimer = React.useRef(undefined);
      React.useEffect(() => {
        if (loaded.current) return undefined;
        loaded.current = true;
        let active = true;
        request(`${BASE}/state`)
          .then(next => { if (active) setState(next); })
          .catch(() => { if (active) setMessage({ key: 'saveFailed' }); });
        return () => { active = false; };
      }, [request]);

      React.useEffect(() => () => {
        if (enrichTimer.current !== undefined) clearTimeout(enrichTimer.current);
      }, []);

      const hostBusy = busyStatuses.has(state.status);
      // Only a running installer needs progress polling: a check request already
      // resolves with its final state, so the page must not tick for it.
      const working = pending === 'install' || state.status === 'downloading' || state.status === 'verifying';
      React.useEffect(() => {
        if (!working) return undefined;
        const timer = setInterval(() => {
          request(`${BASE}/state`).then(setState).catch(() => {});
        }, 800);
        return () => clearInterval(timer);
      }, [working, request]);

      const writable = snapshot?.writable !== false;
      const platform = state.platform && typeof state.platform === 'object' ? state.platform : {};
      const canDownload = platform.canDownload === true;
      const updateAvailable = state.updateAvailable === true;
      const busy = pending !== null || hostBusy;
      const installing = pending === 'install' || state.status === 'downloading' || state.status === 'verifying';

      const statusText = busy
        ? t(installing ? 'installing' : 'checking')
        : state.status === 'error'
          ? `${t('failed')}：${errorText(t, state.error)}`
          : state.status === 'ready' && state.installer?.path
            ? t('ready')
            : updateAvailable
              ? t('available')
              : state.latest
                ? t('upToDate')
                : t('notChecked');
      const statusTone = state.status === 'error' ? 'error' : updateAvailable ? 'update' : state.latest ? 'ok' : 'idle';

      const act = async (kind, path) => {
        if (busy || !writable) return;
        setPending(kind);
        setMessage(null);
        try {
          const next = await request(path);
          setState(next);
          // A page check returns before the optional GitHub release metadata;
          // pick that enrichment up once instead of polling the whole time.
          if (path === `${BASE}/check`) {
            if (enrichTimer.current !== undefined) clearTimeout(enrichTimer.current);
            enrichTimer.current = setTimeout(() => {
              enrichTimer.current = undefined;
              request(`${BASE}/state`).then(setState).catch(() => {});
            }, 2500);
          }
        } catch (error) {
          setMessage({ key: 'saveFailed', detail: String(error?.message ?? error) });
        } finally {
          setPending(null);
        }
      };

      const save = async (field, next) => {
        if (!writable) return;
        setMessage(null);
        try {
          await form.set(field, next);
        } catch {
          setMessage({ key: 'saveFailed' });
        }
      };

      const interval = Number.isFinite(Number(value.intervalHours)) ? Number(value.intervalHours) : 6;
      const prerelease = value.includePrerelease !== false;
      const dirValue = dirDraft ?? (typeof value.downloadDir === 'string' ? value.downloadDir : '');
      const notes = Array.isArray(state.notes) ? state.notes : [];
      const installerReady = state.status === 'ready' && typeof state.installer?.path === 'string';

      return h('section', { className: `vu-page is-${scheme}`, 'aria-label': t('title') },
        h('header', { className: 'vu-head' },
          h('div', { className: 'vu-head-copy' },
            h('h1', null, t('title')),
            h('p', { className: 'vu-subtitle' }, t('subtitle'))),
          h('span', { className: `vu-chip is-${statusTone}`, role: 'status', 'aria-live': 'polite' }, statusText)),

        h('div', { className: 'vu-version' },
          h('div', { className: 'vu-version-main' },
            h('span', { className: 'vu-eyebrow' }, t('current')),
            h('b', { className: 'vu-version-value' }, state.current ?? DASH)),
          h('span', { className: 'vu-version-arrow', 'aria-hidden': 'true' }, '\u2192'),
          h('div', { className: 'vu-version-main' },
            h('span', { className: 'vu-eyebrow' }, t('latest')),
            h('b', { className: 'vu-version-value is-latest' },
              state.latest ?? DASH,
              state.prerelease ? h('i', { className: 'vu-tag' }, t('prerelease')) : null))),

        busy ? h('div', { className: 'vu-progress', role: 'progressbar', 'aria-label': statusText }, h('i')) : null,

        h('div', { className: 'vu-grid' },
          cell(t('channelStable'), state.channels?.stable ?? DASH),
          cell(t('channelDevelop'), state.channels?.develop ?? DASH),
          cell(t('channelNightly'), state.channels?.nightly ?? DASH),
          cell(t('published'), dateText(state.publishedAt)),
          cell(t('checkedAt'), state.checkedAt ? clockText(state.checkedAt) : t('never'))),
        state.installerAvailable === false && updateAvailable
          ? h('p', { className: 'vu-note is-warn' }, t('installerMissing'))
          : null,
        state.releaseUrl
          ? h('p', { className: 'vu-link-line' },
            h('span', null, t('releaseNotes')),
            h('a', { href: state.releaseUrl, target: '_blank', rel: 'noreferrer' }, 'GitHub Releases', ' \u2197'))
          : null,

        notes.length > 0
          ? h('ul', { className: 'vu-notes' }, notes.map((note, index) => h('li', { key: `${note}-${index}` }, noteText(t, note))))
          : null,

        installerReady
          ? h('div', { className: 'vu-ready', role: 'status' },
            h('b', null, t('ready')),
            h('code', null, state.installer.path),
            h('span', null, t('installHint')),
            state.installer.productVersion ? h('small', null, `${t('installerVersion')}: ${state.installer.productVersion}`) : null)
          : null,

        h('div', { className: 'vu-actions' },
          h('button', {
            type: 'button', className: 'vu-button is-primary', disabled: !writable || busy,
            onClick: () => { void act('check', `${BASE}/check`); },
          }, busy && !installing ? t('checking') : t('check')),
          h('button', {
            type: 'button', className: 'vu-button', disabled: !writable || busy || !updateAvailable || !canDownload || state.installerAvailable === false,
            onClick: () => { void act('install', `${BASE}/install${state.latest ? `?version=${encodeURIComponent(state.latest)}` : ''}`); },
          }, installing ? t('installing') : t('install'))),

        !canDownload && platform.key
          ? h('p', { className: 'vu-note' }, t('windowsOnly').replace('{platform}', String(platform.key)))
          : null,
        h('p', { className: 'vu-note' }, t('installHint')),

        h('section', { className: 'vu-settings', 'aria-label': t('settings') },
          h('h2', null, t('settings')),
          h('div', { className: 'vu-row' },
            h('div', { className: 'vu-row-copy' },
              h('h3', null, t('autoCheck')),
              h('p', null, t('autoCheckDescription'))),
            h('select', {
              className: 'vu-select', value: String(interval), disabled: !writable,
              'aria-label': t('autoCheck'),
              onChange: event => { void save('intervalHours', Number(event.target.value)); },
            }, [0, 1, 3, 6, 12, 24].map(hours => h('option', { key: hours, value: String(hours) },
              hours === 0 ? t('autoOff') : hoursText(t, hours))))),
          h('div', { className: 'vu-row' },
            h('div', { className: 'vu-row-copy' },
              h('h3', null, t('includePrerelease')),
              h('p', null, t('includePrereleaseDescription'))),
            h('button', {
              type: 'button', className: 'vu-switch', role: 'switch',
              'aria-label': t('includePrerelease'), 'aria-checked': prerelease,
              disabled: !writable,
              onClick: () => { void save('includePrerelease', !prerelease); },
            }, h('span'))),
          h('div', { className: 'vu-row' },
            h('div', { className: 'vu-row-copy' },
              h('h3', null, t('downloadDir')),
              h('p', null, t('downloadDirDescription'))),
            h('div', { className: 'vu-dir' },
              h('input', {
                className: 'vu-input', type: 'text', value: dirValue, disabled: !writable,
                placeholder: state.settings?.downloadDir || t('downloadDirPlaceholder'),
                'aria-label': t('downloadDir'),
                onChange: event => setDirDraft(event.target.value),
                onBlur: () => {
                  if (dirDraft === null) return;
                  const next = dirDraft;
                  setDirDraft(null);
                  void save('downloadDir', next);
                },
                onKeyDown: event => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  const next = dirDraft;
                  setDirDraft(null);
                  void save('downloadDir', next);
                },
              }),
              h('button', {
                type: 'button', className: 'vu-text-button', disabled: !writable,
                onClick: () => { setDirDraft(''); void save('downloadDir', ''); },
              }, t('restoreDefault'))))),

        h('p', { className: 'vu-status', role: 'status', 'aria-live': 'polite' },
          message !== null ? `${t(message.key)}${message.detail ? ` ${message.detail}` : ''}` : writable ? '' : t('readOnly')),
        h('footer', { className: 'vu-foot' },
          h('span', null, t('footer')),
          h('a', { href: 'https://github.com/deepseek-ai/deepseek-harness/releases', target: '_blank', rel: 'noreferrer' }, 'GitHub Releases \u2197')));
    }

    return {
      inject: ['slots', 'locale', 'configForms', 'theme'],
      apply(ctx) {
        const form = ctx.configForms.get('dsh-version-updater');
        const locale = {};
        for (const lang of ['zh', 'en']) {
          const flat = {};
          for (const [key, text] of Object.entries(dictionaries[lang] ?? {})) flat[key] = text;
          locale[lang] = flat;
        }
        ctx.effect(() => ctx.locale.register(NS, locale));
        // One plugin-owned stylesheet, installed once per activation, instead
        // of re-rendering a large <style> element on every paint.
        ctx.effect(() => {
          const tag = document.createElement('style');
          tag.dataset.plugin = '@local/dsh-version-updater';
          tag.textContent = CSS;
          document.head.appendChild(tag);
          return () => tag.remove();
        });
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'dsh-version-updater',
          order: 7,
          locale: NS,
          label: () => ctx.locale.bind(NS)('title'),
          inject: () => ({ form }),
        }, VersionUpdater));
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'dsh-version-updater',
        }, VersionMark));
      },
    };
  },
});
