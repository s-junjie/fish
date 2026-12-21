import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { useState } from "../../_host";
import type { AgentStrings } from "../i18n";
import { unlockApiVault } from "../storage";
import { VaultInput } from "./VaultInput";

export function VaultUnlockBar({
  context,
  strings,
  onUnlocked
}: {
  context: PluginHostContext;
  strings: AgentStrings;
  onUnlocked: () => Promise<void> | void;
}) {
  const { Button } = context.ui;
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!passphrase || busy) return;
    setBusy(true);
    setError(null);
    const ok = await unlockApiVault(passphrase);
    if (!ok) {
      setError(strings.vaultErrWrong);
      setBusy(false);
      return;
    }
    setPassphrase("");
    setBusy(false);
    await onUnlocked();
  };

  return (
    <div
      data-vault-unlock="true"
      className="px-3.5 py-1.5 border-t border-rule bg-panel flex items-center gap-2 flex-wrap select-none"
    >
      <span className="text-meta text-ink-dim shrink-0">{strings.vaultLocked}</span>
      <div className="flex-1 min-w-0 flex items-center gap-1.5">
        <span className="flex-1 min-w-0">
          <VaultInput
            value={passphrase}
            placeholder={strings.vaultPassphrasePlaceholder}
            onInput={(v) => {
              setPassphrase(v);
              setError(null);
            }}
            onEnter={() => void submit()}
          />
        </span>
        <Button variant="boxed" size="text" disabled={busy || !passphrase} onClick={() => void submit()}>
          {strings.vaultUnlock}
        </Button>
      </div>
      {error && (
        <span role="alert" className="text-meta text-measure-coral leading-snug w-full">
          {error}
        </span>
      )}
    </div>
  );
}
