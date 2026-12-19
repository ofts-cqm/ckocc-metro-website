import type { Locale } from "./i18n";
const en = {
  policy:
    "Image limits have changed. Remove images that exceed the displayed limits or upload smaller images. Your text is saved.",
  pixels: "This image has too many pixels. Resize it before uploading.",
  invalid:
    "This image could not be decoded. Export it again as PNG, JPEG, or static WebP.",
  dailyQuota:
    "Your daily image upload allowance is used. Keep your draft and upload another day, or remove the images to submit text now.",
  storageQuota:
    "Image storage is full. An administrator must free space; you can remove the images to submit text now.",
  configuration:
    "Image uploads are not configured correctly. Contact an administrator. Your text is saved.",
  unknown:
    "The image operation could not be confirmed. Keep this draft while an administrator checks it; do not upload the same image again yet.",
  title: "Images",
  choose: "Choose images",
  hint: "Choose, drop, or paste PNG, JPEG, or static WebP images.",
  limits: "Up to {count} images · {mib} MiB each · {pixels} pixels each",
  caption: "Caption (optional)",
  remove: "Remove image",
  retry: "Retry upload",
  enlarge: "Open full-resolution image",
  close: "Close image",
  zoom: "View at original size",
  fit: "Fit image to screen",
  ready: "Ready",
  uploading: "Uploading",
  validating: "Checking image",
  guest: "Sign in to attach images.",
  interrupted:
    "This upload did not finish. Select the image again or remove it before submitting.",
  expired:
    "This image is no longer available. Select it again or remove it before submitting.",
  blocked:
    "Finish or remove every image before submitting. Your text is saved.",
  count: "Too many images. Remove an image before adding another.",
  size: "This image exceeds the current byte limit. Choose a smaller image.",
  format:
    "Choose PNG, JPEG, or static WebP. Animated images are not supported.",
  limitsFailed:
    "Image limits could not be loaded. Reload to attach images; your text is saved.",
  failed:
    "The image upload failed. Retry, or select the image again after reloading. Your text and completed images are saved.",
  removePublished: "Remove published image",
  confirmRemove: "Remove this image from the discussion and its public links?",
  removed: "Image removed.",
  cleanupPending:
    "The image is hidden here. Public image deletion is still being checked. You do not need to upload it again.",
  checking: "Checking saved images…",
};
type Messages = typeof en;
const cn: Messages = {
  policy:
    "图片限制已更改。请移除超过当前限制的图片，或上传较小的图片。文字已保存。",
  pixels: "此图片像素过多。请缩小图片后再上传。",
  invalid: "无法读取此图片。请重新导出为 PNG、JPEG 或静态 WebP。",
  dailyQuota:
    "今日图片上传额度已用完。请保留草稿改日上传，或移除图片后提交文字。",
  storageQuota:
    "图片存储空间已满，需要管理员释放空间。您也可移除图片后提交文字。",
  configuration: "图片上传配置有误。请联系管理员。文字已保存。",
  unknown:
    "无法确认图片操作结果。请保留草稿，等待管理员检查，暂勿重复上传此图片。",
  title: "图片",
  choose: "选择图片",
  hint: "选择、拖放或粘贴 PNG、JPEG 或静态 WebP 图片。",
  limits: "最多 {count} 张 · 每张 {mib} MiB · 每张 {pixels} 像素",
  caption: "图片说明（可选）",
  remove: "移除图片",
  retry: "重试上传",
  enlarge: "打开原始分辨率图片",
  close: "关闭图片",
  zoom: "查看原始尺寸",
  fit: "适应屏幕",
  ready: "已就绪",
  uploading: "正在上传",
  validating: "正在检查图片",
  guest: "登录后可添加图片。",
  interrupted: "此图片未上传完成。请重新选择图片，或在提交前移除。",
  expired: "此图片已不可用。请重新选择图片，或在提交前移除。",
  blocked: "请完成或移除所有图片后再提交。文字已保存。",
  count: "图片数量超出限制。请先移除一张图片。",
  size: "此图片超过当前文件大小限制。请选择较小的图片。",
  format: "请选择 PNG、JPEG 或静态 WebP，不支持动画图片。",
  limitsFailed: "无法加载图片限制。请刷新后再添加图片；文字已保存。",
  failed:
    "图片上传失败。请重试，或刷新后重新选择图片。文字和已完成的图片已保存。",
  removePublished: "移除已发布图片",
  confirmRemove: "从讨论及公开链接中移除此图片？",
  removed: "图片已移除。",
  cleanupPending:
    "图片已在此隐藏，公开图片的删除结果仍在确认中。无需重新上传。",
  checking: "正在检查已保存的图片…",
};
const tw: Messages = {
  policy:
    "圖片限制已更改。請移除超過目前限制的圖片，或上載較小的圖片。文字已儲存。",
  pixels: "此圖片像素過多。請縮小圖片後再上載。",
  invalid: "無法讀取此圖片。請重新匯出為 PNG、JPEG 或靜態 WebP。",
  dailyQuota:
    "今日圖片上載額度已用完。請保留草稿改日上載，或移除圖片後提交文字。",
  storageQuota:
    "圖片儲存空間已滿，需要管理員釋放空間。您也可移除圖片後提交文字。",
  configuration: "圖片上載設定有誤。請聯絡管理員。文字已儲存。",
  unknown:
    "無法確認圖片操作結果。請保留草稿，等待管理員檢查，暫勿重複上載此圖片。",
  title: "圖片",
  choose: "選擇圖片",
  hint: "選擇、拖放或貼上 PNG、JPEG 或靜態 WebP 圖片。",
  limits: "最多 {count} 張 · 每張 {mib} MiB · 每張 {pixels} 像素",
  caption: "圖片說明（可選）",
  remove: "移除圖片",
  retry: "重試上載",
  enlarge: "開啟原始解像度圖片",
  close: "關閉圖片",
  zoom: "檢視原始尺寸",
  fit: "配合畫面大小",
  ready: "已就緒",
  uploading: "正在上載",
  validating: "正在檢查圖片",
  guest: "登入後可新增圖片。",
  interrupted: "此圖片未上載完成。請重新選擇圖片，或在提交前移除。",
  expired: "此圖片已無法使用。請重新選擇圖片，或在提交前移除。",
  blocked: "請完成或移除所有圖片後再提交。文字已儲存。",
  count: "圖片數量超出限制。請先移除一張圖片。",
  size: "此圖片超過目前檔案大小限制。請選擇較小的圖片。",
  format: "請選擇 PNG、JPEG 或靜態 WebP，不支援動畫圖片。",
  limitsFailed: "無法載入圖片限制。請重新載入後再新增圖片；文字已儲存。",
  failed:
    "圖片上載失敗。請重試，或重新載入後重新選擇圖片。文字和已完成的圖片已儲存。",
  removePublished: "移除已發布圖片",
  confirmRemove: "從討論及公開連結中移除此圖片？",
  removed: "圖片已移除。",
  cleanupPending:
    "圖片已在此隱藏，公開圖片的刪除結果仍在確認中。無需重新上載。",
  checking: "正在檢查已儲存的圖片…",
};
export function attachmentMessages(locale: Locale): Messages {
  return locale === "zh-cn" ? cn : locale === "zh-hk" ? tw : en;
}
