import React, { useState } from 'react';
import { formatSemaineLabel } from '../utils/format';

export default function SemaineSelector({ semaines, value, onChange, label = 'Semaine de collecte' }) {
  const isKnownWeek = semaines.includes(value);
  const [customMode, setCustomMode] = useState(!isKnownWeek && semaines.length > 0);

  return (
    <div className="field">
      <div className="label-row">
        <label>{label}</label>
        <button
          type="button"
          className="link-btn"
          onClick={() => {
            const next = !customMode;
            setCustomMode(next);
            if (!next && semaines.length > 0 && !semaines.includes(value)) {
              onChange(semaines[0]);
            }
          }}
        >
          {customMode ? 'Choisir dans la liste' : 'Autre date'}
        </button>
      </div>
      {customMode || semaines.length === 0 ? (
        <input
          type="date"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
        />
      ) : (
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {semaines.map((s) => (
            <option key={s} value={s}>
              {formatSemaineLabel(s)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
