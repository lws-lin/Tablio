import { avatarImage, avatarSize } from "@tablio/contracts";
import mascot from "./default-avatar.svg";

const key = "tablio.avatar";
export function savedAvatar() {
  return avatarImage.safeParse(localStorage.getItem(key)).data ?? null;
}

export function saveAvatar(image: string | null) {
  if (image) localStorage.setItem(key, image);
  else localStorage.removeItem(key);
}

export async function thumbnail(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw Error("请选择 JPG、PNG 或 WebP 图片");
  if (file.size > 8 * 1024 * 1024) throw Error("图片不能超过 8 MB");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const w = image.naturalWidth,
      h = image.naturalHeight;
    const side = Math.min(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = avatarSize;
    const ctx = canvas.getContext("2d");
    if (ctx && side) {
      ctx.fillStyle = "#94efd4";
      ctx.fillRect(0, 0, avatarSize, avatarSize);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(
        image,
        (w - side) / 2,
        (h - side) / 2,
        side,
        side,
        0,
        0,
        avatarSize,
        avatarSize,
      );
      for (const quality of [0.86, 0.72, 0.56]) {
        const data = canvas.toDataURL("image/jpeg", quality);
        if (avatarImage.safeParse(data).success) return data;
      }
    }
  } catch {
    throw Error("无法读取这张图片，请换一张试试");
  } finally {
    URL.revokeObjectURL(url);
  }
  throw Error("无法生成头像，请换一张图片");
}

export function Avatar({
  image,
  size,
  alt = "",
}: {
  image?: string | null;
  size: number;
  alt?: string;
}) {
  return (
    <img
      src={image || mascot}
      width={size}
      height={size}
      style={{ borderRadius: "50%", flex: "none" }}
      alt={alt}
      draggable={false}
      onError={(event) => {
        if (image && event.currentTarget.getAttribute("src") !== mascot)
          event.currentTarget.src = mascot;
      }}
    />
  );
}
