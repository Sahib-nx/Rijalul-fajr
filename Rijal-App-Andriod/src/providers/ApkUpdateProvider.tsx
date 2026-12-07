import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, type AppStateStatus, Platform } from "react-native";
import {
  ApkUpdateModal,
  type ApkUpdateModalPhase,
} from "@/components/ui/ApkUpdateModal";
import {
  type ApkDownloadProgress,
  type ApkInstallStrategy,
  type ApkReleaseManifest,
  type ApkUpdateCheckResult,
  ApkUpdaterError,
  cancelActiveApkDownload,
  checkForApkUpdate,
  clearDismissedApkVersionCode,
  dismissApkUpdateVersionCode,
  downloadAndInstallApkUpdate,
  getApkInstallStrategy,
  getInstalledApkInfo,
  type InstalledApkInfo,
} from "@/lib/apk-updater";
import { useToast } from "@/providers/ToastProvider";

const AUTO_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

interface ApkUpdateContextValue {
  installedInfo: InstalledApkInfo;
  isChecking: boolean;
  isDownloading: boolean;
  availableManifest: ApkReleaseManifest | null;
  lastCheckStatus: ApkUpdateCheckResult["status"] | null;
  lastCheckError: string | null;
  checkManually: () => Promise<ApkUpdateCheckResult>;
  openPromptIfAvailable: () => void;
}

const ApkUpdateContext = createContext<ApkUpdateContextValue | null>(null);

export function ApkUpdateProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { showToast } = useToast();
  const installedInfo = useMemo(() => getInstalledApkInfo(), []);

  const [isChecking, setIsChecking] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [availableManifest, setAvailableManifest] =
    useState<ApkReleaseManifest | null>(null);
  const [strategy, setStrategy] = useState<ApkInstallStrategy>("browser_handoff");
  const [modalPhase, setModalPhase] = useState<ApkUpdateModalPhase>("idle");
  const [downloadProgress, setDownloadProgress] =
    useState<ApkDownloadProgress | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [lastCheckStatus, setLastCheckStatus] =
    useState<ApkUpdateCheckResult["status"] | null>(null);
  const [lastCheckError, setLastCheckError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const modalVisibleRef = useRef(false);
  const isBusyRef = useRef(false);
  const cancellingRef = useRef(false);
  const promptedInSessionRef = useRef<Set<number>>(new Set());
  const lastAutoCheckAtRef = useRef<number>(0);
  const progressGenRef = useRef<number>(0);
  const activeCheckCountRef = useRef<number>(0);

  useEffect(() => {
    modalVisibleRef.current = modalVisible;
    isBusyRef.current =
      modalPhase === "downloading" ||
      modalPhase === "verifying" ||
      modalPhase === "cancelling";
  }, [modalVisible, modalPhase]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      progressGenRef.current += 1;
      cancelActiveApkDownload();
    };
  }, []);

  const applyCheckResult = useCallback(
    (result: ApkUpdateCheckResult, options: { interactive: boolean }) => {
      if (!mountedRef.current) return;

      setLastCheckStatus(result.status);
      setLastCheckError(result.errorMessage ?? null);

      if (result.status === "update_available" && result.manifest) {
        setAvailableManifest(result.manifest);
        setStrategy(
          result.strategy ??
            getApkInstallStrategy(result.installed.versionCode ?? 3)
        );
        setModalError(null);
        if (!isBusyRef.current) {
          setModalPhase("idle");
          setDownloadProgress(null);
        }

        const alreadyPrompted = promptedInSessionRef.current.has(
          result.manifest.versionCode
        );
        if (options.interactive || !alreadyPrompted) {
          promptedInSessionRef.current.add(result.manifest.versionCode);
          setModalVisible(true);
        }
        return;
      }

      if (result.status === "dismissed" && result.manifest) {
        setAvailableManifest(result.manifest);
        setStrategy(
          result.strategy ??
            getApkInstallStrategy(result.installed.versionCode ?? 3)
        );
        return;
      }

      if (result.status === "up_to_date") {
        setAvailableManifest(null);
        if (options.interactive) {
          showToast(
            `You are up to date (v${result.installed.versionName}, Build ${result.installed.versionCode}).`,
            "success"
          );
        }
        return;
      }

      if (options.interactive && result.errorMessage) {
        showToast(
          result.errorMessage,
          result.status === "unsupported" ? "info" : "error"
        );
      }
    },
    [showToast]
  );

  const runAutoCheck = useCallback(async () => {
    if (Platform.OS !== "android") return;
    if (typeof __DEV__ !== "undefined" && __DEV__) return;
    if (!installedInfo.supported) return;
    if (isBusyRef.current || modalVisibleRef.current) return;

    const now = Date.now();
    if (
      lastAutoCheckAtRef.current > 0 &&
      now - lastAutoCheckAtRef.current < AUTO_CHECK_COOLDOWN_MS
    ) {
      return;
    }
    lastAutoCheckAtRef.current = now;

    if (mountedRef.current) {
      activeCheckCountRef.current += 1;
      setIsChecking(true);
    }
    try {
      const result = await checkForApkUpdate({ respectDismissal: true });
      applyCheckResult(result, { interactive: false });
    } finally {
      activeCheckCountRef.current = Math.max(0, activeCheckCountRef.current - 1);
      if (mountedRef.current && activeCheckCountRef.current === 0) {
        setIsChecking(false);
      }
    }
  }, [applyCheckResult, installedInfo.supported]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void runAutoCheck();
    }, 1_500);

    const subscription = AppState.addEventListener(
      "change",
      (nextState: AppStateStatus) => {
        if (nextState === "active") {
          void runAutoCheck();
        }
      }
    );

    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [runAutoCheck]);

  const checkManually = useCallback(async (): Promise<ApkUpdateCheckResult> => {
    if (isBusyRef.current && availableManifest) {
      setModalVisible(true);
      return {
        status: "update_available",
        installed: installedInfo,
        manifest: availableManifest,
        strategy,
      };
    }

    if (mountedRef.current) {
      activeCheckCountRef.current += 1;
      setIsChecking(true);
    }
    try {
      const result = await checkForApkUpdate({ respectDismissal: false });
      applyCheckResult(result, { interactive: true });
      return result;
    } finally {
      activeCheckCountRef.current = Math.max(0, activeCheckCountRef.current - 1);
      if (mountedRef.current && activeCheckCountRef.current === 0) {
        setIsChecking(false);
      }
    }
  }, [applyCheckResult, availableManifest, installedInfo, strategy]);

  const openPromptIfAvailable = useCallback(() => {
    if (!availableManifest) return;
    setModalError(null);
    if (!isBusyRef.current) {
      setModalPhase("idle");
      setDownloadProgress(null);
    }
    setModalVisible(true);
  }, [availableManifest]);

  const handleLater = useCallback(() => {
    if (isBusyRef.current) return;
    setModalVisible(false);
    setModalError(null);
    setModalPhase("idle");
    setDownloadProgress(null);

    if (availableManifest) {
      promptedInSessionRef.current.add(availableManifest.versionCode);
      void dismissApkUpdateVersionCode(availableManifest.versionCode);
    }
  }, [availableManifest]);

  const handleCancelDownload = useCallback(() => {
    if (!isBusyRef.current || cancellingRef.current) return;
    cancellingRef.current = true;
    progressGenRef.current += 1;
    cancelActiveApkDownload();
    if (!mountedRef.current) return;
    setModalPhase("cancelling");
    setModalError(null);
    setModalVisible(false);
  }, []);

  const handleUpdate = useCallback(async () => {
    if (!availableManifest || isBusyRef.current || cancellingRef.current) return;

    isBusyRef.current = true;
    cancellingRef.current = false;
    const progressGeneration = ++progressGenRef.current;
    const shouldReportProgress = () =>
      mountedRef.current &&
      !cancellingRef.current &&
      progressGeneration === progressGenRef.current;

    setModalError(null);

    const activeStrategy = getApkInstallStrategy(
      installedInfo.versionCode ?? 3
    );
    if (activeStrategy === "in_app_download") {
      setModalPhase("downloading");
      setDownloadProgress({
        bytesWritten: 0,
        totalBytes: availableManifest.sizeBytes,
        fraction: 0,
      });
    }

    try {
      const outcome = await downloadAndInstallApkUpdate(availableManifest, {
        onProgress: (progress) => {
          if (!shouldReportProgress()) return;
          setDownloadProgress(progress);
          if (progress.fraction !== null && progress.fraction >= 1) {
            setModalPhase("verifying");
          }
        },
      });

      if (!mountedRef.current || cancellingRef.current) return;

      void clearDismissedApkVersionCode();
      setModalPhase("idle");
      setDownloadProgress(null);
      setModalVisible(false);

      showToast(
        outcome.mode === "browser_handoff"
          ? "Download opened in browser; complete installation there."
          : "Android installer opened; confirm installation to finish.",
        "info"
      );
    } catch (error) {
      if (!mountedRef.current) return;

      if (
        cancellingRef.current ||
        (error instanceof ApkUpdaterError &&
          error.code === "download_cancelled")
      ) {
        setModalPhase("idle");
        setDownloadProgress(null);
        setModalError(null);
        return;
      }

      const message =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : "Unable to complete the app update. Please try again.";
      setModalPhase("error");
      setModalError(message);
    } finally {
      isBusyRef.current = false;
      cancellingRef.current = false;
      if (mountedRef.current) {
        setDownloadProgress(null);
        setModalPhase((prev) =>
          prev === "downloading" ||
          prev === "verifying" ||
          prev === "cancelling"
            ? "idle"
            : prev
        );
      }
    }
  }, [availableManifest, installedInfo.versionCode, showToast]);

  const contextValue = useMemo<ApkUpdateContextValue>(
    () => ({
      installedInfo,
      isChecking,
      isDownloading:
        modalPhase === "downloading" ||
        modalPhase === "verifying" ||
        modalPhase === "cancelling",
      availableManifest,
      lastCheckStatus,
      lastCheckError,
      checkManually,
      openPromptIfAvailable,
    }),
    [
      installedInfo,
      isChecking,
      modalPhase,
      availableManifest,
      lastCheckStatus,
      lastCheckError,
      checkManually,
      openPromptIfAvailable,
    ]
  );

  return (
    <ApkUpdateContext.Provider value={contextValue}>
      {children}
      <ApkUpdateModal
        visible={modalVisible}
        installed={installedInfo}
        manifest={availableManifest}
        strategy={strategy}
        phase={modalPhase}
        progress={downloadProgress}
        errorMessage={modalError}
        onUpdate={() => {
          void handleUpdate();
        }}
        onLater={handleLater}
        onCancelDownload={handleCancelDownload}
      />
    </ApkUpdateContext.Provider>
  );
}

export function useApkUpdate(): ApkUpdateContextValue {
  const ctx = useContext(ApkUpdateContext);
  if (!ctx) {
    throw new Error("useApkUpdate must be used within ApkUpdateProvider");
  }
  return ctx;
}
