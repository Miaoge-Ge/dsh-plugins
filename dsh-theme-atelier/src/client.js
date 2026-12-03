window.__ModuleLoader__.load({
  id: '@local/dsh-theme-atelier',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'theme.atelier';
    /*__CATALOG__*/
    /*__CORE__*/
    /*__LOCALES__*/
    /*__STYLES__*/

    const SERIF = '"Sitka Display", "Palatino Linotype", "Book Antiqua", Charter, Georgia, "Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "STSong", SimSun, serif';

    // Native is a selectable choice like every theme, so the panel needs a
    // representative palette for its preview. It follows the host's default
    // light/dark surfaces and blue accent, but is never installed as a theme
    // layer: choosing it simply releases this plugin's overrides.
    const NATIVE = {
      id: 'native',
      design: 'minimal',
      radii: [4, 6, 8, 10, 12, 14],
      light: {
        bg: '#ffffff', sidebar: '#f5f6f8', surface: '#ffffff', raised: '#ffffff',
        text: '#1f2329', muted: '#5c6370', accent: '#4176e6', line: '#e4e7ec',
        soft: '#f0f2f5', code: '#f7f8fa', onAccent: '#ffffff',
      },
      dark: {
        bg: '#151517', sidebar: '#101012', surface: '#1c1d20', raised: '#232428',
        text: '#e8eaed', muted: '#a0a4ab', accent: '#7aaaff', line: '#33353a',
        soft: '#292a2e', code: '#191a1d', onAccent: '#151517',
      },
    };

    function PaletteMark({ size = 18 }) {
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M4 19 10 5h4l6 14h-5l-1.4-4H9.4L8 19z', fill: 'currentColor' }));
    }

    function CheckMark() {
      return h('svg', { viewBox: '0 0 12 12', width: 10, height: 10, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M2.2 6.2 4.8 8.8 9.8 3.4', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }

    function previewStyle(palette, theme, scheme, signature) {
      const details = theme.id === 'native' ? null : compileTheme(theme, signature);
      return {
        '--pv-bg': palette.bg,
        '--pv-sidebar': details?.['--dsw-specific-sidebar-fill']?.[scheme] ?? palette.sidebar,
        '--pv-surface': details?.['--dsw-alias-card-fill']?.[scheme] ?? palette.surface,
        '--pv-input': details?.['--dsw-specific-input-major']?.[scheme] ?? palette.surface,
        '--pv-raised': palette.raised,
        '--pv-text': palette.text,
        '--pv-muted': palette.muted,
        '--pv-accent': palette.accent,
        '--pv-on-accent': palette.onAccent,
        '--pv-line': details?.['--dsw-alias-border-l1']?.[scheme] ?? palette.line,
        '--pv-soft': palette.soft,
        '--pv-code': palette.code,
        '--pv-rad': signature ? `${Math.min(theme.radii[2], 26)}px` : '7px',
        '--pv-font': signature && ['editorial', 'organic', 'botanical', 'classic'].includes(theme.design) ? SERIF : 'inherit',
      };
    }

    const choices = [NATIVE, ...themes];
    const labelOf = (id, t) => t(id === 'native' ? 'native' : `${id}.name`);
    const selectTheme = snapshot => snapshot;

    function ThemePreview({ theme, scheme, signature, t }) {
      return h('div', { className: 'at-specimen', style: previewStyle(theme[scheme], theme, scheme, signature),
        role: 'img', 'aria-label': `${t('preview')}, ${labelOf(theme.id, t)}, ${t(scheme)}` },
        h('div', { className: 'at-preview-bar' }, h(PaletteMark, { size: 14 }), t('previewChat')),
        h('div', { className: 'at-preview-body' },
          h('div', { className: 'at-prompt' }, t('previewPrompt')),
          h('div', { className: 'at-response' },
            h('strong', null, t('previewAnswer')),
            h('code', null, h('b', null, 'const'), ' theme = ', h('span', null, `"${theme.id}"`))),
          h('div', { className: 'at-composer' }, t('previewInput'), h('span', null, '↑'))));
    }

    function Picker({ draft, applied, scheme, browse, busy, t }) {
      const browseEdge = event => {
        if (event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        const id = (event.key === 'Home' ? choices[0] : choices[choices.length - 1]).id;
        const input = Array.from(event.currentTarget.form.elements).find(item => item.type === 'radio' && item.value === id);
        input?.focus();
        browse(id);
      };
      return h('div', { className: 'at-picker' },
        h('form', { className: 'at-rail', onSubmit: event => event.preventDefault() },
          h('fieldset', { disabled: busy },
            h('legend', null, t('collection')),
            choices.map(theme => h('label', { key: theme.id, className: 'at-chip' },
              h('input', { name: 'atelier-preview', type: 'radio', value: theme.id, checked: theme.id === draft,
                onChange: () => browse(theme.id), onKeyDown: browseEdge }),
              h('span', { className: 'at-chip-face' },
                h('span', { className: 'at-swatch', 'aria-hidden': true, style: {
                  '--sample-bg': theme[scheme].bg, '--sample-soft': theme[scheme].soft, '--sample-ink': theme[scheme].accent,
                } }),
                h('span', { className: 'at-chip-name' }, labelOf(theme.id, t)),
                theme.id === applied ? h('span', { className: 'at-chip-check' }, h(CheckMark), h('span', { className: 'at-sr' }, t('applied'))) : null))))),
        h('label', { className: 'at-select' }, t('collection'),
          h('select', { value: draft, disabled: busy, onChange: event => browse(event.target.value) },
            choices.map(theme => h('option', { key: theme.id, value: theme.id },
              labelOf(theme.id, t) + (theme.id === applied ? ` (${t('applied')})` : ''))))));
    }

    function ModeGroup({ label, modes, value, choose, disabled, t }) {
      return h('div', { className: 'at-segment', role: 'group', 'aria-label': label },
        modes.map(mode => h('button', { key: mode, type: 'button', 'aria-pressed': value === mode,
          disabled, onClick: () => choose(mode) }, t(mode))));
    }

    function Atelier({ t, useSettings, useTheme, useLegacyTheme, save, setMode, compatible }) {
      const readTheme = useTheme ?? useLegacyTheme;
      const settings = useSettings(), current = readTheme(selectTheme);
      const value = settings.value ?? {};
      const applied = choices.find(theme => theme.id === value.theme)?.id ?? 'native';
      const [draft, setDraft] = React.useState(null);
      const [previewMode, setPreviewMode] = React.useState('follow');
      const [pending, setPending] = React.useState(false);
      const [message, setMessage] = React.useState('');
      const scheme = current?.active?.colorScheme === 'dark' ? 'dark' : 'light';
      const previewScheme = previewMode === 'follow' ? scheme : previewMode;
      const theme = choices.find(choice => choice.id === (draft ?? applied)) ?? NATIVE;
      const ready = settings.status === 'ready';
      const locked = pending || !ready || !settings.writable || !compatible;
      const alreadyApplied = ready && theme.id === applied;
      const run = async (operation, onAccepted) => {
        if (locked) return;
        setPending(true); setMessage('');
        try {
          const accepted = await operation();
          if (accepted) onAccepted?.();
          setMessage(accepted ? 'saved' : 'saveError');
        } catch { setMessage('saveError'); }
        finally { setPending(false); }
      };
      const browse = id => { setDraft(id); setMessage(''); };
      const feedback = h('p', { className: 'at-status', role: message === 'saveError' ? 'alert' : 'status' },
        pending ? t('saving') : message ? t(message) : '');
      return h('section', { className: 'at-page', 'aria-label': t('title') },
        h('header', { className: 'at-head' }, h('h1', null, t('title'))),
        !compatible ? h('p', { className: 'at-note', role: 'alert' }, t('unsupported')) : null,
        !ready ? h('p', { className: 'at-note', role: 'status' }, t(settings.status === 'unavailable' ? 'unavailable' : 'loading')) : null,
        ready && !settings.writable ? h('p', { className: 'at-note' }, t('readOnly')) : null,
        h('div', { className: 'at-gallery' },
          h(Picker, { draft: theme.id, applied: ready ? applied : null, scheme: previewScheme, browse, busy: pending, t }),
          h('div', { className: 'at-proof' },
            h('div', { className: 'at-proof-head' }, h('h2', null, labelOf(theme.id, t)),
              h('div', { className: 'at-preview-controls' }, h('span', null, t('previewMode')),
                h(ModeGroup, { label: t('previewMode'), modes: ['follow', 'light', 'dark'], value: previewMode, choose: setPreviewMode, t }))),
            h(ThemePreview, { theme, scheme: previewScheme, signature: value.signature !== false, t }),
            h('div', { className: 'at-apply-row' },
              h('p', { className: 'at-current' }, t('current'), ' ', h('b', null, ready ? labelOf(applied, t) : '—')),
              h('button', { type: 'button', className: 'at-apply', disabled: locked || alreadyApplied,
                onClick: () => run(() => save('theme', theme.id), () => setDraft(null)) },
              alreadyApplied ? h(CheckMark) : null, t(alreadyApplied ? 'applied' : 'apply'))))),
        feedback,
        h('section', { className: 'at-settings', 'aria-label': t('makeItYours') },
          h('h2', null, t('makeItYours')),
          h('div', { className: 'at-row' },
            h('h3', null, t('appearance')),
            h(ModeGroup, { label: t('appearance'), modes: ['light', 'dark', 'system'], value: current?.preference,
              disabled: locked, choose: mode => run(() => setMode(mode)), t })),
          h('div', { className: 'at-row' },
            h('div', null, h('h3', null, t('signature')), h('p', null, t('signatureDescription'))),
            h('button', { type: 'button', className: 'at-switch', role: 'switch', 'aria-label': t('signature'),
              'aria-checked': value.signature !== false, disabled: locked,
              onClick: () => run(() => save('signature', value.signature === false)) }, h('span')))));
    }

    return {
      inject: ['slots', 'theme', 'configForms', 'locale'],
      apply(ctx) {
        const compatible = typeof ctx.theme.overrideTokens === 'function';
        const form = ctx.configForms.get('theme-atelier');
        const nativeForm = ctx.configForms.get('ui-theme');
        const locale = {};
        for (const lang of ['zh', 'en']) {
          locale[lang] = { ...dictionaries[lang].ui };
          for (const theme of themes) locale[lang][`${theme.id}.name`] = theme.name[lang];
        }
        ctx.effect(() => ctx.locale.register(NS, locale));
        if (compatible) ctx.effect(() => mountLayer(ctx.theme, form, themes));
        // Styles belong to the plugin lifecycle, never mutate host stylesheet rules.
        ctx.effect(() => {
          const tag = document.createElement('style');
          tag.dataset.plugin = '@local/dsh-theme-atelier';
          tag.textContent = styles;
          document.head.appendChild(tag);
          return () => tag.remove();
        });
        const subscribeForm = notify => form.subscribe(notify);
        const getForm = () => form.getSnapshot();
        const subscribeTheme = notify => ctx.on('theme/change', notify);
        const getTheme = () => ctx.theme.getTheme();
        const actions = {
          compatible,
          useSettings: () => React.useSyncExternalStore(subscribeForm, getForm, getForm),
          useLegacyTheme: () => React.useSyncExternalStore(subscribeTheme, getTheme, getTheme),
          save: (field, value) => form.set(field, value),
          // Use the native settings queue so failures reach this panel and every
          // Appearance control follows the same accepted preference.
          setMode: mode => nativeForm.set('preference', mode),
        };
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'theme-atelier', order: 5, locale: NS,
          label: () => ctx.locale.bind(NS)('title'), inject: () => actions,
        }, Atelier));
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon', id: 'theme-atelier',
        }, PaletteMark));
      },
    };
  },
});
