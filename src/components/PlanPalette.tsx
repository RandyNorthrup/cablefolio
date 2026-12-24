// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/index.ts';
import { Icon } from './Icon.tsx';
import { PLAN_TOOLS, type ToolId } from './plan-tools.ts';
import styles from './PlanPalette.module.css';

interface PlanPaletteProps {
  readonly activeTool: ToolId;
  readonly onPick: (tool: ToolId) => void;
  readonly onUndo: () => void;
  readonly canUndo: boolean;
}

/**
 * The drawing palette: one button per tool, touch-first (each a 44 px
 * target), the active one pressed. Undo removes the last shape drawn. The
 * canvas below reads the active tool.
 */
export function PlanPalette({ activeTool, onPick, onUndo, canUndo }: PlanPaletteProps) {
  return (
    <div className={styles['palette']} role="toolbar" aria-label={t('plan_palette.drawing_tools')}>
      {PLAN_TOOLS.map((tool) => (
        <button
          key={tool.id}
          type="button"
          className={styles['tool']}
          aria-pressed={activeTool === tool.id}
          aria-label={tool.label}
          data-tooltip={tool.label}
          onClick={() => {
            onPick(tool.id);
          }}
        >
          <Icon name={tool.icon} />
          <span className={styles['label']}>{tool.label}</span>
        </button>
      ))}
      <button
        type="button"
        className={styles['tool']}
        disabled={!canUndo}
        aria-label={t('plan_palette.undo_the_last_shape')}
        data-tooltip="Undo"
        onClick={onUndo}
      >
        <Icon name="arrow-left" />
        <span className={styles['label']}>{t('plan_palette.undo')}</span>
      </button>
    </div>
  );
}
