import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { useState } from "../../_host";
import type { AgentStrings } from "../i18n";
import {
  MIN_PASSPHRASE_LENGTH,
  changeApiPassphrase,
  disableApiPassphrase,
  enableApiPassphrase,
  lockApiVault,
  resetApiVault,
  unlockApiVault,
  type VaultError,
  type VaultStatus
} from "../storage";
import { VaultInput } from "./VaultInput";

type VaultForm = "enable" | "change" | "disable" | "reset";

function errorMessage(code: VaultError | null, strings: AgentStrings): string | null {
  if (!code) return null;
  if (code === "wrong") return strings.vaultErrWrong;
  if (code === "too_short") return strings.vaultErrTooShort(MIN_PASSPHRASE_LENGTH);
  if (code === "unavailable") return strings.vaultErrUnavailable;
  return strings.vaultErrFailed;
}

export function ApiVaultPanel({
  context,
  strings,
  vault,
  onRefresh
}: {
  context: PluginHostContext;
  strings: AgentStrings;
  vault: VaultStatus;
  onRefresh: () => Promise<void>;
}) {
  const { Button } = context.ui;
  const [form, setForm] = useState<VaultForm | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [unlockPw, setUnlockPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const resetForm = () => {
    setForm(null);
    setCurrent("");
    setNext("");
    setConfirm("");
    setError(null);
  };

  const openForm = (target: VaultForm) => {
    setForm(target);
    setCurrent("");
    setNext("");
    setConfirm("");
    setError(null);
  };

  const finish = async (code: VaultError | null) => {
    if (code) {
      setError(errorMessage(code, strings));
      return;
    }
    resetForm();
    await onRefresh();
  };

  const runWithBusy = async (task: () => Promise<VaultError | null>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await finish(await task());
    } finally {
      setBusy(false);
    }
  };

  const submitUnlock = async () => {
    if (!unlockPw || busy) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await unlockApiVault(unlockPw);
      if (!ok) {
        setError(strings.vaultErrWrong);
        return;
      }
      setUnlockPw("");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const submitEnable = () => {
    if (next.length < MIN_PASSPHRASE_LENGTH) {
      setError(strings.vaultErrTooShort(MIN_PASSPHRASE_LENGTH));
      return;
    }
    if (next !== confirm) {
      setError(strings.vaultPassphraseMismatch);
      return;
    }
    void runWithBusy(() => enableApiPassphrase(next));
  };

  const submitChange = () => {
    if (!current) {
      setError(strings.vaultErrWrong);
      return;
    }
    if (next.length < MIN_PASSPHRASE_LENGTH) {
      setError(strings.vaultErrTooShort(MIN_PASSPHRASE_LENGTH));
      return;
    }
    if (next !== confirm) {
      setError(strings.vaultPassphraseMismatch);
      return;
    }
    void runWithBusy(() => changeApiPassphrase(current, next));
  };

  const submitDisable = () => {
    if (!current) {
      setError(strings.vaultErrWrong);
      return;
    }
    void runWithBusy(() => disableApiPassphrase(current));
  };

  const handleLock = async () => {
    lockApiVault();
    resetForm();
    await onRefresh();
  };

  const statusText =
    vault.mode === "unavailable"
      ? strings.vaultUnavailable
      : vault.mode === "passphrase"
        ? vault.locked
          ? strings.vaultLocked
          : strings.vaultPassphraseOn
        : strings.vaultDeviceOn;

  const linkClass = "text-meta font-mono text-ink-muted hover:text-ink transition-colors";
  const dangerClass = "text-meta font-mono text-ink-muted hover:text-measure-coral transition-colors";

  return (
    <div data-api-vault="true" className="flex flex-col gap-1.5 pt-2 border-t border-rule">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <span className="text-meta text-ink-dim leading-snug">{statusText}</span>
          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
            {vault.mode === "passphrase" && !vault.locked && form === null && (
              <>
                <button type="button" className={linkClass} onClick={() => void handleLock()}>
                  {strings.vaultLockNow}
                </button>
                <button type="button" className={linkClass} onClick={() => openForm("change")}>
                  {strings.vaultChangePassphrase}
                </button>
                <button type="button" className={linkClass} onClick={() => openForm("disable")}>
                  {strings.vaultDisablePassphrase}
                </button>
              </>
            )}
            {vault.mode === "passphrase" && form === null && (
              <button type="button" className={dangerClass} onClick={() => openForm("reset")}>
                {strings.vaultReset}
              </button>
            )}
          </div>
        </div>
        {vault.mode === "device" && form === null && (
          <div>
            <Button variant="boxed" size="text" onClick={() => openForm("enable")}>
              {strings.vaultSetPassphrase}
            </Button>
          </div>
        )}
      </div>

      {vault.mode === "passphrase" && vault.locked && form === null && (
        <div className="flex items-center gap-1.5">
          <span className="flex-1 min-w-0">
            <VaultInput
              value={unlockPw}
              placeholder={strings.vaultPassphrasePlaceholder}
              onInput={(v) => {
                setUnlockPw(v);
                setError(null);
              }}
              onEnter={() => void submitUnlock()}
            />
          </span>
          <Button variant="boxed" size="text" disabled={busy || !unlockPw} onClick={() => void submitUnlock()}>
            {strings.vaultUnlock}
          </Button>
        </div>
      )}

      {form === "enable" && (
        <div className="flex flex-col gap-1.5">
          <VaultInput
            value={next}
            placeholder={strings.vaultPassphraseNew}
            onInput={(v) => {
              setNext(v);
              setError(null);
            }}
            onEnter={submitEnable}
          />
          <VaultInput
            value={confirm}
            placeholder={strings.vaultPassphraseConfirm}
            onInput={(v) => {
              setConfirm(v);
              setError(null);
            }}
            onEnter={submitEnable}
          />
          <span className="text-meta text-ink-dim leading-snug">
            {strings.vaultPassphraseHint(MIN_PASSPHRASE_LENGTH)} {strings.vaultProtectHint}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="primary" size="text" disabled={busy} onClick={submitEnable}>
              {strings.vaultApply}
            </Button>
            <button type="button" className={linkClass} onClick={resetForm}>
              {strings.vaultCancel}
            </button>
          </div>
        </div>
      )}

      {form === "change" && (
        <div className="flex flex-col gap-1.5">
          <VaultInput
            value={current}
            placeholder={strings.vaultPassphraseCurrent}
            onInput={(v) => {
              setCurrent(v);
              setError(null);
            }}
            onEnter={submitChange}
          />
          <VaultInput
            value={next}
            placeholder={strings.vaultPassphraseNew}
            onInput={(v) => {
              setNext(v);
              setError(null);
            }}
            onEnter={submitChange}
          />
          <VaultInput
            value={confirm}
            placeholder={strings.vaultPassphraseConfirm}
            onInput={(v) => {
              setConfirm(v);
              setError(null);
            }}
            onEnter={submitChange}
          />
          <span className="text-meta text-ink-dim leading-snug">
            {strings.vaultPassphraseHint(MIN_PASSPHRASE_LENGTH)}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="primary" size="text" disabled={busy} onClick={submitChange}>
              {strings.vaultApply}
            </Button>
            <button type="button" className={linkClass} onClick={resetForm}>
              {strings.vaultCancel}
            </button>
          </div>
        </div>
      )}

      {form === "disable" && (
        <div className="flex flex-col gap-1.5">
          <VaultInput
            value={current}
            placeholder={strings.vaultPassphraseCurrent}
            onInput={(v) => {
              setCurrent(v);
              setError(null);
            }}
            onEnter={submitDisable}
          />
          <div className="flex items-center gap-2">
            <Button variant="primary" size="text" disabled={busy} onClick={submitDisable}>
              {strings.vaultApply}
            </Button>
            <button type="button" className={linkClass} onClick={resetForm}>
              {strings.vaultCancel}
            </button>
          </div>
        </div>
      )}

      {form === "reset" && (
        <div className="flex flex-col gap-1.5">
          <span className="text-meta text-measure-coral leading-snug">{strings.vaultResetConfirmText}</span>
          <div className="flex items-center gap-2">
            <Button
              variant="boxed"
              size="text"
              disabled={busy}
              onClick={() => void runWithBusy(async () => {
                await resetApiVault();
                return null;
              })}
            >
              {strings.vaultResetConfirmAction}
            </Button>
            <button type="button" className={linkClass} onClick={resetForm}>
              {strings.vaultCancel}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="text-meta text-measure-coral leading-snug break-words">
          {error}
        </div>
      )}
    </div>
  );
}
