import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import { APP_VERSION } from "../../core/version";
import {
  applyUpdate,
  autoCheckEnabled,
  checkAtLaunch,
  checkForUpdate,
  consumeJustUpdated,
  disabledReason,
  isConfigured,
  isNewer,
  setAutoCheckEnabled,
  type ApplyOutcome,
  type DisabledReason,
  type UpdateCheck
} from "../../core/update";
import type { DesignDocument } from "../../core/dsl/types";
import { useHostLifecycle } from "./lifecycle";

const LAUNCH_CHECK_DELAY_MS = 1500;

export interface UpdateStatus {
  configured: boolean;
  checkable: boolean;
  blocked: DisabledReason | null;
  version: string;
  check: UpdateCheck | null;
  checking: boolean;
  applying: boolean;
  applied: ApplyOutcome | null;
  announced: string | null;
  clearAnnouncement: () => void;
  autoCheck: boolean;
  setAutoCheck: (on: boolean) => void;
  panelOpen: boolean;
  openPanel: () => void;
  closePanel: () => void;
  checkNow: () => void;
  update: () => void;
  reload: () => void;
}

export function resolveJustUpdatedCheck(
  justInstalled: string | null,
  currentVersion: string
): UpdateCheck | null {
  if (!justInstalled || isNewer(justInstalled, currentVersion)) return null;
  return { status: "current", version: currentVersion };
}

export function useUpdateStatus(
  doc: DesignDocument,
  onApplied?: (payloadHash?: string) => void | Promise<void>
): UpdateStatus {
  const configured = isConfigured();
  const blocked = disabledReason();
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState<ApplyOutcome | null>(null);
  const [announced, setAnnounced] = useState<string | null>(null);
  const [autoCheck, setAutoCheckState] = useState(autoCheckEnabled);
  const [panelOpen, setPanelOpen] = useState(false);
  const liveRef = useRef(true);
  liveRef.current = true;

  useHostLifecycle(() => {
    if (typeof window !== "undefined") {
      const mock = (available = true, version = "0.2.0") => {
        if (available) {
          setCheck({
            status: "update",
            release: {
              app: "fish",
              version,
              url: `https://dl.fish.themindstudio.cc/shell/${version}/index.html`,
              sha256: "0".repeat(64)
            }
          });
          setAnnounced(version);
        } else {
          setCheck(null);
          setAnnounced(null);
          setApplied(null);
        }
      };
      (window as any).__mockUpdate = mock;

      if (window.location.search.includes("mockUpdate") || window.location.hash.includes("mockUpdate")) {
        const timer = setTimeout(() => {
          if (liveRef.current) mock(true, "0.2.0");
        }, 300);
        return () => {
          liveRef.current = false;
          clearTimeout(timer);
        };
      }
    }

    return () => {
      liveRef.current = false;
    };
  });

  useHostLifecycle(() => {
    if (!configured) return;
    const justInstalledCheck = resolveJustUpdatedCheck(consumeJustUpdated(), APP_VERSION);
    if (justInstalledCheck) {
      setCheck(justInstalledCheck);
      return;
    }
    const timer = setTimeout(() => {
      void checkAtLaunch().then((result) => {
        if (!liveRef.current || !result) return;
        setCheck(result);
        if (result.status === "update") setAnnounced(result.release.version);
      });
    }, LAUNCH_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  });

  const checkNow = useCallback(() => {
    if (checking) return;
    setChecking(true);
    void checkForUpdate({ manual: true }).then((result) => {
      if (!liveRef.current) return;
      setCheck(result);
      setChecking(false);
    });
  }, [checking]);

  const setAutoCheck = useCallback((on: boolean) => {
    setAutoCheckEnabled(on);
    setAutoCheckState(on);
  }, []);

  const update = useCallback(() => {
    if (applying || check?.status !== "update") return;
    setApplying(true);
    void applyUpdate(doc, check.release).then(async (outcome) => {
      if (outcome.ok && onApplied) {
        await onApplied(outcome.payloadHash);
      }
      if (!liveRef.current) return;
      setApplying(false);
      setApplied(outcome);
    });
  }, [applying, check, doc, onApplied]);

  const reload = useCallback(() => {
    location.reload();
  }, []);

  const clearAnnouncement = useCallback(() => setAnnounced(null), []);
  const openPanel = useCallback(() => setPanelOpen(true), []);
  const closePanel = useCallback(() => setPanelOpen(false), []);

  return useMemo(
    () => ({
      configured,
      checkable: blocked === null,
      blocked,
      version: APP_VERSION,
      check,
      checking,
      applying,
      applied,
      announced,
      clearAnnouncement,
      autoCheck,
      setAutoCheck,
      panelOpen,
      openPanel,
      closePanel,
      checkNow,
      update,
      reload
    }),
    [
      configured,
      blocked,
      check,
      checking,
      applying,
      applied,
      announced,
      clearAnnouncement,
      autoCheck,
      setAutoCheck,
      panelOpen,
      openPanel,
      closePanel,
      checkNow,
      update,
      reload
    ]
  );
}
