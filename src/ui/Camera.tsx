import { Camera as CameraIcon, ImageUp, Loader2, RotateCcw, ScanBarcode } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { readProductCode } from "../lib/barcode";
import { useEscape } from "./Modals";

export interface Photo {
  /** base64, no data: prefix */
  base64: string;
  /** "jpg", "png", … */
  ext: string;
}

/**
 * The webcam, to take a picture of a bag or bottle or to read its barcode. `scan` looks for a
 * barcode in every frame and hands it over as soon as it sees one (a code can also be typed);
 * `photo` takes a still to keep (or picks a picture file, for a computer without a camera).
 */
export function CameraModal({
  mode,
  title,
  onPhoto,
  onCode,
  onClose,
}: {
  mode: "photo" | "scan";
  title?: string;
  onPhoto?: (p: Photo) => void | Promise<void>;
  onCode?: (code: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>(() => localStorage.getItem("keel.camera") ?? "");
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);
  const [still, setStill] = useState<Photo>();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const close = useCallback(() => onClose(), [onClose]);
  useEscape(close);

  // start the camera (again when another is picked); stop it when the window closes
  useEffect(() => {
    let stream: MediaStream | undefined;
    let live = true;
    setReady(false);
    setError(undefined);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("This window can't use a camera.");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "environment" }), width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then(async (s) => {
        if (!live) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => {});
        }
        setReady(true);
        const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
        if (live) setDevices(all);
      })
      .catch((e: unknown) => {
        if (!live) return;
        const name = e instanceof DOMException ? e.name : "";
        if (deviceId && name === "OverconstrainedError") {
          localStorage.removeItem("keel.camera");
          setDeviceId("");
        } else
          setError(
            name === "NotAllowedError"
              ? "Keel isn't allowed to use the camera. In Windows Settings → Privacy & security → Camera, turn on camera access for desktop apps."
              : name === "NotFoundError"
                ? "No camera found."
                : "The camera didn't start (another app may be using it).",
          );
      });
    return () => {
      live = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [deviceId]);

  /** The current frame, at most `max` pixels wide. */
  const frame = (max: number): HTMLCanvasElement | undefined => {
    const v = video.current;
    if (!v || !v.videoWidth) return undefined;
    const scale = Math.min(1, max / v.videoWidth);
    const c = document.createElement("canvas");
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
    return c;
  };

  // scanning: look at a frame a few times a second until a barcode turns up
  useEffect(() => {
    if (mode !== "scan" || !ready) return;
    let stop = false;
    const tick = async () => {
      while (!stop) {
        const c = frame(1280);
        if (c) {
          try {
            const code = await readProductCode(c.getContext("2d")!.getImageData(0, 0, c.width, c.height));
            if (code && !stop) {
              stop = true;
              setBusy(true);
              await onCode?.(code);
              return;
            }
          } catch (e) {
            setError(`The barcode reader didn't load: ${e instanceof Error ? e.message : String(e)}`);
            return;
          }
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    };
    void tick();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, ready]);

  const snap = () => {
    const c = frame(1600);
    if (c) setStill({ base64: c.toDataURL("image/jpeg", 0.85).split(",")[1], ext: "jpg" });
  };

  const fromFile = (f?: File) => {
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      const url = String(r.result);
      const ext = (f.name.split(".").pop() ?? "jpg").toLowerCase().replace("jpeg", "jpg");
      setStill({ base64: url.split(",")[1], ext });
    };
    r.readAsDataURL(f);
  };

  const use = async () => {
    if (!still) return;
    setBusy(true);
    try {
      await onPhoto?.(still);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={close}>
      <div className="modal camera-modal" role="dialog" aria-label={title ?? (mode === "scan" ? "Scan a barcode" : "Take a photo")} onMouseDown={(e) => e.stopPropagation()}>
        <h2>{title ?? (mode === "scan" ? "Scan a barcode" : "Take a photo")}</h2>
        <div className={`camera-stage${mode === "scan" ? " scanning" : ""}`}>
          {/* the video stays mounted under a still, so Retake picks the stream straight back up */}
          <video ref={video} muted playsInline hidden={!!still} />
          {still && <img src={`data:image/${still.ext === "jpg" ? "jpeg" : still.ext};base64,${still.base64}`} alt="The photo taken" />}
          {mode === "scan" && ready && !error && <span className="camera-aim" aria-hidden="true" />}
          {!ready && !error && !still && (
            <span className="camera-note">
              <Loader2 size={16} className="spin" aria-hidden="true" /> Starting the camera…
            </span>
          )}
          {error && !still && <span className="camera-note error">{error}</span>}
        </div>
        {devices.length > 1 && !still && (
          <label className="camera-device">
            Camera
            <select
              value={deviceId}
              onChange={(e) => {
                localStorage.setItem("keel.camera", e.target.value);
                setDeviceId(e.target.value);
              }}
            >
              <option value="">Default</option>
              {devices.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Camera ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
        )}

        {mode === "scan" ? (
          <form
            className="camera-typed"
            onSubmit={(e) => {
              e.preventDefault();
              const code = typed.replace(/[\s-]/g, "");
              if (!/^\d{8,14}$/.test(code)) return;
              setBusy(true);
              void Promise.resolve(onCode?.(code)).finally(() => setBusy(false));
            }}
          >
            <p className="muted small">
              {busy ? (
                <>
                  <Loader2 size={13} className="spin" aria-hidden="true" /> Looking it up…
                </>
              ) : (
                <>
                  <ScanBarcode size={13} aria-hidden="true" /> Hold the barcode up to the camera, or type its digits:
                </>
              )}
            </p>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} inputMode="numeric" placeholder="0 12345 67890 5" aria-label="Barcode digits" />
          </form>
        ) : null}

        <div className="modal-actions">
          {mode === "photo" && (
            <>
              <input ref={file} type="file" accept="image/*" hidden onChange={(e) => fromFile(e.target.files?.[0])} />
              <button type="button" className="ghost" onClick={() => file.current?.click()} style={{ marginRight: "auto" }}>
                <ImageUp size={14} aria-hidden="true" /> From a file
              </button>
            </>
          )}
          <button type="button" className="ghost" onClick={close}>
            Cancel
          </button>
          {mode === "photo" &&
            (still ? (
              <>
                <button type="button" onClick={() => setStill(undefined)} disabled={busy}>
                  <RotateCcw size={14} aria-hidden="true" /> Retake
                </button>
                <button type="button" className="primary" onClick={() => void use()} disabled={busy}>
                  Use photo
                </button>
              </>
            ) : (
              <button type="button" className="primary" onClick={snap} disabled={!ready}>
                <CameraIcon size={14} aria-hidden="true" /> Take photo
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}
