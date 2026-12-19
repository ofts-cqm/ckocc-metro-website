/** Nonsecret runtime policy and durable attachment references shared with composers. */
export interface AttachmentLimits {
  maxImages: number;
  maxBytes: number;
  maxPixels: number;
}
export interface AttachmentReference {
  id: string;
  caption: string;
}
export interface PublishedAttachment extends AttachmentReference {
  imageUrl: string;
  previewUrl: string;
  width: number;
  height: number;
}
