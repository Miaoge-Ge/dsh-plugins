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
    /*__ICONS__*/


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
        text: '#1f2329', muted: '#5c6370', accent: '#315fd0', line: '#e4e7ec',
        soft: '#f0f2f5', code: '#f7f8fa', onAccent: '#ffffff',
      },
      dark: {
        bg: '#151517', sidebar: '#101012', surface: '#1c1d20', raised: '#232428',
        text: '#e8eaed', muted: '#a0a4ab', accent: '#7aaaff', line: '#33353a',
        soft: '#292a2e', code: '#191a1d', onAccent: '#151517',
      },
    };

    function Icon({ name, size = 16, weight = 1.8 }) {
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: weight, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false },
      icons[name].map(([type, properties], key) => h(type, { ...properties, key })));
    }

    function PaletteMark({ size = 18 }) {
      return h(Icon, { name: 'SwatchBook', size });
    }

    function previewStyle(palette, theme, scheme, signature) {
      const details = theme.id === 'native' ? null : compileTheme(theme, signature);
      return {
        '--pv-bg': palette.bg,
        '--pv-sidebar': details?.['--dsw-specific-sidebar-fill']?.[scheme] ?? palette.sidebar,
        '--pv-input': details?.['--dsw-specific-input-major']?.[scheme] ?? palette.surface,
        '--pv-text': palette.text,
        '--pv-muted': palette.muted,
        '--pv-accent': palette.accent,
        '--pv-on-accent': palette.onAccent,
        '--pv-line': details?.['--dsw-alias-border-l1']?.[scheme] ?? palette.line,
        '--pv-soft': palette.soft,
        '--pv-code': palette.code,
        '--pv-rad': `${Math.min(10, (signature ? theme.radii[2] : 9) * .7)}px`,
        '--pv-shadow': details?.['--dsw-shadow-lv1']?.[scheme] ?? 'none',
        '--pv-depth': theme.dark.sidebar,
        '--pv-font': details?.['--dsw-font-markdown-h2-font-family']?.[scheme] ?? 'inherit',
        '--pv-weight': details?.['--dsw-font-markdown-h2-font-weight']?.[scheme] ?? '600',
      };
    }

    const choices = [NATIVE, ...themes];
    const labelOf = (id, t) => t(id === 'native' ? 'native' : `${id}.name`);
    const selectTheme = snapshot => snapshot;

    // Each print uses the same paper, accent and ink as its workspace. The
    // silhouette stays recognizable at both swatch and preview sizes.
    const cuts = {
      native: ['M0 30 C26 89 56 -19 120 19', 'M0 8 C36 68 59 4 120 37', 'M0 28 C35 17 62 90 120 23', 'M0 49 C35 20 62 89 120 39'],
      minimal: ['M0 46 L88 0 H120', 'M0 58 L103 0 H120', 'M0 25 L68 43 L120 13', 'M0 38 L68 55 L120 27'],
      editorial: ['M0 29 Q40 46 120 6', 'M0 27 Q63 11 120 35', 'M0 40 Q60 28 120 47', 'M0 57 Q62 37 120 53'],
      glass: ['M0 4 L120 38', 'M0 20 L120 52', 'M0 59 L76 13 L120 2', 'M0 66 L97 24 L120 19'],
      organic: ['M0 45 C43 28 50 -11 120 17', 'M0 14 C26 58 76 -2 120 24', 'M0 35 C56 2 64 77 120 22', 'M0 54 C59 19 65 83 120 42'],
      geometric: ['M0 27 H41 V13 H83 V0 H120', 'M0 53 H32 V37 H76 V20 H120', 'M0 10 H20 V28 H56 V44 H120', 'M0 58 H68 V39 H99 V26 H120'],
      terminal: ['M0 7 L55 31 L120 12', 'M0 22 L55 42 L120 24', 'M0 37 L54 52 L120 38', 'M0 63 L120 17'],
      botanical: ['M0 38 Q46 47 81 0 H120', 'M0 42 C63 59 60 2 120 10', 'M0 7 Q47 53 120 33', 'M0 57 Q49 69 120 23'],
      studio: ['M0 19 Q28 -2 59 20 T120 8', 'M0 46 Q61 -2 120 36', 'M0 16 Q37 61 85 31 L120 12', 'M0 30 Q44 77 120 34'],
      soft: ['M0 38 C24 -7 62 30 120 8', 'M0 7 Q27 49 66 31 T120 33', 'M0 43 Q28 6 75 40 T120 34', 'M0 58 Q30 29 64 51 T120 39'],
      classic: ['M0 20 L45 38 L120 0', 'M0 4 L54 31 L120 7', 'M0 23 L59 48 L120 20', 'M0 46 L45 57 L120 33'],
    };

    function printColors(theme, scheme) {
      const p = theme[scheme], dark = scheme === 'dark';
      const paper = p.sidebar, light = theme.dark.accent, ink = theme.light.accent;
      // The paper and terminal families share indigo ink, but not their surfaces.
      if (theme.design === 'editorial') {
        return dark ? [p.raised, p.line, p.bg, p.accent, paper] : [p.bg, paper, p.line, ink, p.text];
      }
      if (theme.design === 'terminal') {
        return dark ? [p.raised, p.line, p.accent, ink, p.code] : [p.sidebar, p.line, p.muted, light, p.text];
      }
      return dark
        ? [mix(paper, light, .19), mix(ink, light, .43), mix(ink, light, .12), mix(ink, paper, .52), paper]
        : [mix(p.bg, light, .39), mix(paper, light, .75), mix(light, ink, .32), ink, mix(ink, p.text, .58)];
    }

    function Print({ theme, scheme }) {
      const colors = printColors(theme, scheme);
      const layers = theme.id === 'native' ? cuts.native : cuts[theme.design];
      return h('svg', { className: 'at-print', viewBox: '0 0 120 64', preserveAspectRatio: 'none',
        'aria-hidden': true, focusable: false },
        h('rect', { width: 120, height: 64, fill: colors[0] }),
        layers.map((curve, index) => h('path', { key: index, d: `${curve} V65 H0 Z`, fill: colors[index + 1] })));
    }

    function ThemePreview({ theme, scheme, signature, t }) {
      return h('div', { className: 'at-specimen', style: previewStyle(theme[scheme], theme, scheme, signature),
        role: 'img', 'aria-label': `${t('preview')}, ${labelOf(theme.id, t)}, ${t(scheme)}` },
        h(Print, { theme, scheme }),
        h('div', { className: 'at-window', 'aria-hidden': true },
          h('div', { className: 'at-sidebar' },
            h('div', { className: 'at-window-tools' }, h(Icon, { name: 'PanelLeft', size: 14 }), h(Icon, { name: 'SquarePen', size: 13 })),
            h('span', { className: 'at-project' }, h(Icon, { name: 'Folder', size: 13 }), t('previewProject')),
            h('span', { className: 'at-session' }, t('previewSession')),
            h('span', null, t('previewOther')), h('span', null, t('previewNotes'))),
          h('div', { className: 'at-conversation' },
            h('div', { className: 'at-prompt' }, t('previewPrompt')),
            h('div', { className: 'at-response' },
              h('strong', null, t('previewAnswer')),
              h('code', null, h(Icon, { name: 'Terminal', size: 14 }), h('b', null, 'npm'), ' run dev')),
            h('div', { className: 'at-composer' }, h(Icon, { name: 'Plus', size: 14 }), t('previewInput'),
              h('span', null, h(Icon, { name: 'ArrowUp', size: 12, weight: 2.5 }))))));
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
      return h('form', { className: 'at-picker', onSubmit: event => event.preventDefault() },
        h('fieldset', { disabled: busy },
          h('legend', { className: 'at-sr' }, t('collection')),
          choices.map(theme => {
            const active = theme.id === applied;
            const name = labelOf(theme.id, t);
            return h('label', { key: theme.id, className: 'at-chip', title: name },
              h('input', { name: 'atelier-preview', type: 'radio', value: theme.id, checked: theme.id === draft,
                'aria-label': active ? `${name} (${t('applied')})` : name,
                onChange: () => browse(theme.id), onKeyDown: browseEdge }),
              h('span', { className: 'at-swatch' },
                h(Print, { theme, scheme }),
                active ? h('span', { className: 'at-check' }, h(Icon, { name: 'Check', size: 12, weight: 2.8 })) : null),
              h('span', { className: 'at-chip-name' }, name));
          })));
    }

    const modeIcons = { follow: 'SunMoon', light: 'Sun', dark: 'Moon', system: 'Monitor' };
    function ModeGroup({ label, modes, value, choose, disabled, t, compact }) {
      return h('div', { className: 'at-segment', role: 'group', 'aria-label': label },
        modes.map(mode => h('button', { key: mode, type: 'button', 'aria-pressed': value === mode,
          'aria-label': t(mode), title: t(mode), disabled, onClick: () => choose(mode) },
        h(Icon, { name: modeIcons[mode], size: 15 }), compact ? null : t(mode))));
    }

    function Atelier({ t, useSettings, useTheme, useLegacyTheme, save, setMode, compatible }) {
      const readTheme = useTheme ?? useLegacyTheme;
      const settings = useSettings(), current = readTheme(selectTheme);
      const value = settings.value ?? {};
      const applied = choices.find(theme => theme.id === value.theme)?.id ?? 'native';
      const [draft, setDraft] = React.useState(null);
      const [previewMode, setPreviewMode] = React.useState('follow');
      const [pending, setPending] = React.useState('');
      const [message, setMessage] = React.useState('');
      const scheme = current?.active?.colorScheme === 'dark' ? 'dark' : 'light';
      const previewScheme = previewMode === 'follow' ? scheme : previewMode;
      const theme = choices.find(choice => choice.id === (draft ?? applied)) ?? NATIVE;
      const ready = settings.status === 'ready';
      const busy = Boolean(pending);
      const locked = busy || !ready || !settings.writable || !compatible;
      const alreadyApplied = ready && theme.id === applied;
      const backLabel = t('back').replace('{name}', labelOf(applied, t));
      const run = async (field, operation, onAccepted) => {
        if (locked) return;
        setPending(field); setMessage('');
        try {
          const accepted = await operation();
          if (accepted) onAccepted?.();
          setMessage(accepted ? 'saved' : 'saveError');
        } catch { setMessage('saveError'); }
        finally { setPending(''); }
      };
      const browse = id => { setDraft(id === applied ? null : id); setMessage(''); };
      const applyTheme = () => !alreadyApplied && run('theme', () => save('theme', theme.id), () => setDraft(null));
      return h('section', { className: 'at-page', 'aria-label': t('title') },
        h('header', { className: 'at-head' },
          h('h1', null, t('title')),
          h('div', { className: 'at-lighting' }, h('span', null, t('previewMode')),
            h(ModeGroup, { label: t('previewMode'), modes: ['follow', 'light', 'dark'], value: previewMode,
              choose: setPreviewMode, compact: true, t }))),
        !compatible ? h('p', { className: 'at-note', role: 'alert' }, t('unsupported')) : null,
        !ready ? h('p', { className: 'at-note', role: 'status' }, t(settings.status === 'unavailable' ? 'unavailable' : 'loading')) : null,
        ready && !settings.writable ? h('p', { className: 'at-note' }, t('readOnly')) : null,
        h(ThemePreview, { theme, scheme: previewScheme, signature: value.signature !== false, t }),
        h('div', { className: 'at-caption' },
          h('h2', { 'aria-live': 'polite' }, labelOf(theme.id, t)),
          ready && !alreadyApplied ? h('button', { type: 'button', className: 'at-back', title: backLabel,
            'aria-label': backLabel, disabled: busy, onClick: () => browse(applied) }, h(Icon, { name: 'RotateCcw', size: 15 })) : null,
          h('button', { type: 'button', className: 'at-apply', disabled: locked || alreadyApplied,
            'data-applied': alreadyApplied, onClick: applyTheme },
          alreadyApplied ? h(Icon, { name: 'Check', size: 15, weight: 2.2 }) : null,
          t(pending === 'theme' ? 'saving' : alreadyApplied ? 'applied' : 'apply'))),
        h(Picker, { draft: theme.id, applied: ready ? applied : null, scheme: previewScheme, browse, busy, t }),
        message === 'saveError' ? h('p', { className: 'at-note', role: 'alert' }, t(message)) : null,
        h('span', { role: 'status', className: 'at-sr' }, busy ? t('saving') : message === 'saved' ? t(message) : ''),
        h('section', { className: 'at-settings', 'aria-label': t('makeItYours'), 'aria-busy': busy },
          h('div', { className: 'at-row' },
            h('h3', null, h(Icon, { name: 'Monitor' }), t('appearance')),
            h(ModeGroup, { label: t('appearance'), modes: ['light', 'dark', 'system'], value: current?.preference,
              disabled: locked, choose: mode => run('preference', () => setMode(mode)), t })),
          h('div', { className: 'at-row' },
            h('h3', null, h(Icon, { name: 'CaseSensitive', size: 18 }), t('signature')),
            h('button', { type: 'button', className: 'at-switch', role: 'switch', 'aria-label': t('signature'),
              'aria-checked': value.signature !== false, disabled: locked,
              onClick: () => run('signature', () => save('signature', value.signature === false)) }, h('span')))));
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
