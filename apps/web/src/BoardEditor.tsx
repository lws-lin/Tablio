import { useEffect, useId, useRef, useState } from "react";
import { roleId, roleInfo, type Board } from "@tablio/contracts/werewolf";
import { defaultBoard, validateBoard } from "@tablio/werewolf";
import type { Send } from "./Recovery";
import { createPortal } from "react-dom";
import { RoleBadge } from "./RoleBadge";
import { Icon } from "./Pieces";
import s from "./board.module.css";

export const victories = {
  parity: "人数判定",
  eliminateAll: "屠城",
  eliminateGroup: "屠边",
};
const notices = {
  GROUP_FALLBACK: "缺少平民或神职，保存后自动改为屠城",
  WOLF_MAJORITY: "狼人已达到半数，建议调整阵营比例",
  NONSTANDARD_RATIO: "狼人数量与推荐预设不同",
  INVALID_BOARD: "人数或时长有误，请检查设置",
  MISSING_CAMP: "至少需要一名狼人和一名好人",
  INITIAL_PARITY: "人数判定要求狼人少于半数",
};
const flags = {
  witchDoublePotion: "女巫同夜可用两瓶药",
  sheriff: "警长竞选",
  wolfSelfTarget: "允许自刀",
  guardAndSaveKills: "同守同救出局",
  extendSpeech: "允许延时",
  interruption: "允许插麦",
  shotLastWords: "枪击后有遗言",
  revealOnDeath: "出局公开身份",
  deadSeeRoles: "出局可见全场身份",
  showWolfChatInReplay: "复盘公开狼聊",
};
const clocks = {
  nightSeconds: "夜间行动",
  witchSeconds: "女巫",
  speechSeconds: "单人发言",
  discussionSeconds: "自由讨论",
  voteSeconds: "投票",
  pkSeconds: "PK 发言",
  lastWordsSeconds: "遗言",
  nominationSeconds: "上警",
  withdrawalSeconds: "退水",
  directionSeconds: "选方向",
  shotSeconds: "开枪",
  badgeSeconds: "传徽",
  drawAfterCycles: "平局轮数",
};
const choices = {
  victory: { label: "胜负条件", values: victories },
  speechMode: {
    label: "发言模式",
    values: { ordered: "顺序发言", free: "自由讨论", mixed: "顺序后自由讨论" },
  },
  lastWords: {
    label: "遗言",
    values: {
      all: "全部",
      firstNightAndExile: "首夜与放逐",
      exileOnly: "仅放逐",
    },
  },
  witchSelfSave: {
    label: "女巫自救",
    values: { firstNight: "仅首夜", always: "每夜", never: "禁止" },
  },
};
const keys = <T extends object>(data: T) => Object.keys(data) as (keyof T)[];
export function lineup(b: Board) {
  return roleId.options
    .filter((r) => b.counts[r])
    .map(
      (r) => (r === "wolf" ? "狼人" : roleInfo[r].name) + " ×" + b.counts[r],
    );
}
function custom(b: Board) {
  const base = defaultBoard(b.size);
  return (
    roleId.options.some((r) => (b.counts[r] ?? 0) !== (base.counts[r] ?? 0)) ||
    keys(base).some(
      (k) => k !== "counts" && JSON.stringify(b[k]) !== JSON.stringify(base[k]),
    )
  );
}

const tabs = [
  { id: "roles", label: "角色", icon: "cards" },
  { id: "rules", label: "规则", icon: "settings" },
  { id: "time", label: "计时", icon: "clock" },
] as const;
type Tab = (typeof tabs)[number]["id"];

function Counter({
  label,
  value,
  onChange,
  max,
  unit,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  max?: number;
  unit?: string;
}) {
  const min = unit ? 1 : 0;
  return (
    <div className={s.counter}>
      <button
        aria-label={"减少" + label}
        title={"减少" + label}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Icon name="minus" />
      </button>
      <input
        aria-label={label}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={unit && !value ? "" : value}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (
            Number.isSafeInteger(next) &&
            next >= 0 &&
            (max === undefined || next <= max)
          )
            onChange(next);
        }}
      />
      {unit && <small>{unit}</small>}
      <button
        aria-label={"增加" + label}
        title={"增加" + label}
        disabled={value >= (max ?? Number.MAX_SAFE_INTEGER)}
        onClick={() => onChange(value + 1)}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}

function Switch({
  label,
  checked,
  changed,
  onChange,
}: {
  label: string;
  checked: boolean;
  changed: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={s.option} data-changed={changed}>
      {label}
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

type PanelProps = {
  draft: Board;
  base: Board;
  update: (change: Partial<Board>) => void;
};
function RolesPanel({
  draft,
  base,
  update,
  host,
  count,
  preset,
}: PanelProps & {
  host: boolean;
  count: number;
  preset: (size: number, guard?: boolean) => void;
}) {
  return (
    <>
      {host && (
        <>
          <div className={s.row}>
            <h4>本局人数</h4>
            <button onClick={() => preset(draft.size)} title="恢复本局默认配置">
              <Icon name="reset" />
              恢复默认
            </button>
          </div>
          <div className={s.sizes} role="group" aria-label="人数">
            {Array.from({ length: 14 }, (_, i) => i + 5).map((n) => (
              <button
                key={n}
                aria-pressed={draft.size === n}
                aria-label={n + " 人"}
                onClick={() => {
                  if (draft.size !== n) preset(n);
                }}
              >
                {n}
              </button>
            ))}
          </div>
        </>
      )}
      <div className={s.row}>
        <h4>角色分配</h4>
        <span className={s.total} data-invalid={count !== draft.size}>
          {count} / {draft.size}
        </span>
        {host && draft.size === 12 && (
          <button className={s.variant} onClick={() => preset(12, true)}>
            预女猎守
          </button>
        )}
      </div>
      <div className={s.roster}>
        {roleId.options.map((r) => {
          const n = draft.counts[r] ?? 0;
          return (
            <div
              key={r}
              className={s.role}
              data-group={roleInfo[r].group}
              data-active={!!n}
              data-changed={n !== (base.counts[r] ?? 0)}
            >
              <RoleBadge role={r} />
              <div>
                <b>{roleInfo[r].name}</b>
                {host ? (
                  <Counter
                    label={roleInfo[r].name}
                    value={n}
                    max={draft.size}
                    onChange={(v) =>
                      update({ counts: { ...draft.counts, [r]: v } })
                    }
                  />
                ) : (
                  <span>{n ? n + " 人" : "未上场"}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function RulesPanel({ draft, base, update }: PanelProps) {
  const id = useId();
  return (
    <>
      {keys(choices).map((k) => (
        <div key={k} className={s.choice} data-changed={draft[k] !== base[k]}>
          <h4>{choices[k].label}</h4>
          <div role="radiogroup" aria-label={choices[k].label}>
            {Object.entries(choices[k].values).map(([value, text]) => (
              <label key={value}>
                <input
                  type="radio"
                  name={id + k}
                  checked={draft[k] === value}
                  onChange={() => update({ [k]: value })}
                />
                <span>{text}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
      <h4 className={s.subtitle}>技能与信息公开</h4>
      {keys(flags).map((k) => (
        <Switch
          key={k}
          label={flags[k]}
          checked={draft[k]}
          changed={draft[k] !== base[k]}
          onChange={(v) => update({ [k]: v })}
        />
      ))}
      {keys(draft.canExplode).map((k) => (
        <Switch
          key={k}
          label={roleInfo[k].name + "可自爆"}
          checked={draft.canExplode[k]}
          changed={draft.canExplode[k] !== base.canExplode[k]}
          onChange={(v) =>
            update({ canExplode: { ...draft.canExplode, [k]: v } })
          }
        />
      ))}
    </>
  );
}

function TimePanel({
  draft,
  base,
  update,
  host,
}: PanelProps & { host: boolean }) {
  return (
    <>
      <div className={s.row}>
        <h4>阶段时长</h4>
        {host && <small>轻点数字可直接输入</small>}
      </div>
      <p className={s.timing}>
        线下每组角色各有一段「夜间行动」时间，线上共用一段。女巫单独计时。
      </p>
      {keys(clocks).map((k) => {
        const unit = k === "drawAfterCycles" ? "轮" : "秒";
        return (
          <div className={s.option} key={k} data-changed={draft[k] !== base[k]}>
            {clocks[k]}
            {host ? (
              <Counter
                label={clocks[k]}
                value={draft[k]}
                unit={unit}
                onChange={(v) => update({ [k]: v })}
              />
            ) : (
              <b>
                {draft[k]} {unit}
              </b>
            )}
          </div>
        );
      })}
    </>
  );
}

type Props = {
  board: Board;
  compact?: boolean;
  saveHint?: string;
  version: number;
  host: boolean;
  disabled: boolean;
  send: Send;
};
export function BoardEditor(props: Props) {
  const { board, host } = props;
  const [open, setOpen] = useState(false);
  return (
    <>
      {props.compact ? (
        <button
          aria-label="本局规则"
          title="本局规则"
          onClick={() => setOpen(true)}
        >
          <Icon name="book" />
        </button>
      ) : (
        <button className={s.summary} onClick={() => setOpen(true)}>
          <strong>
            <Icon name="book" />
            {host ? "配置板子" : "本局规则"} ·{" "}
            {custom(board) ? "自定义" : "标准局"} · {victories[board.victory]}
          </strong>
          <span>
            {lineup(board).map((role) => (
              <span key={role}>{role}</span>
            ))}
          </span>
        </button>
      )}
      {open &&
        createPortal(
          <BoardSheet {...props} onClose={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}

function BoardSheet({
  board,
  saveHint,
  version,
  host,
  disabled,
  send,
  onClose,
}: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>("roles");
  const [draft, setDraft] = useState(board);
  const [replacement, setReplacement] = useState<Board>();
  const [issue, report] = useState("");
  const [editing] = useState(version);
  const base = defaultBoard(draft.size);
  const count = Object.values(draft.counts).reduce((sum, n) => sum + n, 0);
  const check = validateBoard(draft);
  const title = host ? "配置板子" : "本局规则";
  const id = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  function update(change: Partial<Board>) {
    setDraft({ ...draft, ...change });
    report("");
  }
  function preset(size: number, guard = false) {
    const next = defaultBoard(size, guard ? "twelveGuard" : "standard");
    if (custom(draft)) {
      setReplacement(next);
      confirm.current?.showModal();
    } else update(next);
  }
  function save() {
    if (!host || disabled || !check.ok) return;
    send({ type: "configure", board: draft, version: editing }, (message) => {
      if (message) report(message);
      else dialog.current?.close();
    });
  }
  const hint =
    issue ||
    (!check.ok
      ? check.code === "COUNT_MISMATCH"
        ? (count < draft.size ? "还缺 " : "多了 ") +
          Math.abs(count - draft.size) +
          " 人，请调整角色"
        : notices[check.code]
      : check.warnings.map((w) => notices[w]).join(" · "));
  return (
    <dialog
      ref={dialog}
      className={s.sheet}
      aria-label={title}
      data-readonly={!host}
      onClose={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <header>
        <h3>{title}</h3>
        <span>{draft.size} 人局</span>
        <button
          onClick={() => dialog.current?.close()}
          aria-label="关闭规则"
          title="关闭"
        >
          <Icon name="close" />
        </button>
      </header>
      <div className={s.tabs} role="tablist" aria-label="板子设置">
        {tabs.map(({ id: key, label, icon }, index) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            id={id + key}
            aria-controls={id + "panel"}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)}
            onKeyDown={(e) => {
              const step =
                e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              const next = tabs[(index + step + tabs.length) % tabs.length].id;
              setTab(next);
              document.getElementById(id + next)?.focus();
            }}
          >
            <Icon name={icon} />
            {label}
          </button>
        ))}
      </div>
      <div
        key={tab}
        id={id + "panel"}
        role="tabpanel"
        aria-labelledby={id + tab}
        tabIndex={0}
        className={s.scroll}
      >
        <fieldset disabled={!host || disabled}>
          {tab === "roles" && (
            <RolesPanel {...{ draft, base, update, host, count, preset }} />
          )}
          {tab === "rules" && <RulesPanel {...{ draft, base, update }} />}
          {tab === "time" && <TimePanel {...{ draft, base, update, host }} />}
        </fieldset>
      </div>
      <div className={s.bottom}>
        <span role="status" data-warning={!!hint}>
          {hint ||
            saveHint ||
            (host ? "保存后全员需重新准备" : "由房主配置板子")}
        </span>
        {host ? (
          <button disabled={disabled || !check.ok} onClick={save}>
            <Icon name="check" />
            保存板子
          </button>
        ) : (
          <button onClick={() => dialog.current?.close()}>知道了</button>
        )}
      </div>
      <dialog ref={confirm} className={s.confirm} aria-label="替换当前板子">
        <h3>替换当前板子？</h3>
        <p>
          切换到 {replacement?.size} 人
          {replacement?.size === 12 && replacement.counts.guard
            ? "预女猎守"
            : "标准局"}
          后，当前自定义的角色、规则和计时都会重置。
        </p>
        <div>
          <button onClick={() => confirm.current?.close()}>取消</button>
          <button
            disabled={!host || disabled}
            onClick={() => {
              if (replacement) update(replacement);
              confirm.current?.close();
            }}
          >
            确认替换
          </button>
        </div>
      </dialog>
    </dialog>
  );
}
