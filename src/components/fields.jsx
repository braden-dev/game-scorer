export function NumberField({
  value,
  onChange,
  placeholder = '0',
  label,
  suffix,
  autoFocus,
  allowNegative,
  className = '',
  ariaLabel,
  size,
}) {
  return (
    <label className={`numfield${size ? ` numfield-${size}` : ''} ${className}`.trim()}>
      {label && <span className="numfield-label">{label}</span>}
      <span className="numfield-box">
        <input
          type="text"
          inputMode={allowNegative ? 'text' : 'numeric'}
          pattern={allowNegative ? '-?[0-9]*' : '[0-9]*'}
          value={value}
          placeholder={placeholder}
          autoFocus={autoFocus}
          aria-label={ariaLabel}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const raw = e.target.value.replace('−', '-')
            const re = allowNegative ? /^-?\d*$/ : /^\d*$/
            if (re.test(raw)) onChange(raw)
          }}
        />
        {suffix && <span className="numfield-suffix">{suffix}</span>}
      </span>
    </label>
  )
}

export function Stepper({ value, onChange, min = 0, max = 99, label }) {
  return (
    <div className="stepper">
      {label && <span className="stepper-label">{label}</span>}
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} aria-label="decrease">−</button>
      <span className="stepper-value">{value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + 1))} aria-label="increase">+</button>
    </div>
  )
}

export function Toggle({ checked, onChange, children, className = '' }) {
  return (
    <button
      type="button"
      className={`toggle${checked ? ' on' : ''} ${className}`.trim()}
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
    >
      <span className="toggle-dot" />
      {children}
    </button>
  )
}

/**
 * Pill segmented control. `options` = [{ value, label, icon? }].
 * Renders a radiogroup so screen readers announce the current choice.
 */
export function Segmented({ value, onChange, options, label, className = '', size }) {
  return (
    <div
      className={`segmented${size ? ` segmented-${size}` : ''} ${className}`.trim()}
      role="radiogroup"
      aria-label={label}
      style={{ '--seg-count': options.length }}
    >
      {options.map((option) => {
        const selected = option.value === value
        const Icon = option.icon
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`segmented-option${selected ? ' selected' : ''}`}
            onClick={() => { if (!selected) onChange(option.value) }}
          >
            {Icon && <Icon size={15} aria-hidden="true" />}
            <span>{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * Horizontally scrolling filter chips (single choice). Options may carry an
 * `icon` component or a `glyph` node rendered before the label.
 */
export function ChipRow({ value, onChange, options, label, className = '' }) {
  return (
    <div className={`chip-row ${className}`.trim()} role="radiogroup" aria-label={label}>
      {label && <span className="chip-row-label" aria-hidden="true">{label}</span>}
      <div className="chip-row-scroll">
        {options.map((option) => {
          const selected = option.value === value
          const Icon = option.icon
          return (
            <button
              key={String(option.value)}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`chip${selected ? ' active' : ''}`}
              onClick={() => { if (!selected) onChange(option.value) }}
            >
              {Icon && <Icon size={14} aria-hidden="true" />}
              {option.glyph}
              <span>{option.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function fieldVisible(field, settings) {
  return typeof field.when !== 'function' || field.when(settings)
}

export function SettingsForm({ fields, settings, onChange }) {
  return (
    <div className="settings-grid">
      {fields.filter((f) => fieldVisible(f, settings)).map((f) => (
        <div className={`setting setting-${f.type || 'number'}`} key={f.key}>
          <label htmlFor={`set-${f.key}`}>{f.label}</label>
          {f.type === 'select' ? (
            <select
              id={`set-${f.key}`}
              value={String(settings[f.key])}
              onChange={(e) => {
                const raw = e.target.value
                const opt = f.options.find((o) => String(o.value) === raw)
                onChange(f.key, opt ? opt.value : raw)
              }}
            >
              {f.options.map((o) => (
                <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
              ))}
            </select>
          ) : f.type === 'segmented' ? (
            <Segmented
              label={f.label}
              value={settings[f.key]}
              options={f.options}
              onChange={(value) => onChange(f.key, value)}
            />
          ) : f.type === 'toggle' ? (
            <Toggle checked={Boolean(settings[f.key])} onChange={(value) => onChange(f.key, value)}>
              {settings[f.key] ? (f.onLabel || 'On') : (f.offLabel || 'Off')}
            </Toggle>
          ) : f.type === 'text' ? (
            <input
              id={`set-${f.key}`}
              type="text"
              value={settings[f.key] ?? ''}
              maxLength={f.maxLength || 40}
              placeholder={f.placeholder}
              onChange={(e) => onChange(f.key, e.target.value)}
            />
          ) : (
            <input
              id={`set-${f.key}`}
              type="number"
              inputMode="numeric"
              value={settings[f.key]}
              min={f.min}
              max={f.max}
              step={f.step || 1}
              onChange={(e) => onChange(f.key, e.target.value === '' ? '' : Number(e.target.value))}
            />
          )}
          {f.help && <p className="setting-help">{f.help}</p>}
        </div>
      ))}
    </div>
  )
}
