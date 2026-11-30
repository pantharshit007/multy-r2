export type DuplicateStrategy = "keep" | "skip" | "rename";

export type ImageOutputFormat = "webp" | "jpeg" | "png";

export interface ImageUploadSettings {
  compressImagesBeforeUploading: boolean;
  removeExif: boolean;
  outputFormat: ImageOutputFormat;
  maxWidth: number | null;
  maxHeight: number | null;
  imageQuality: number;
}

export interface UploadSettings {
  duplicateStrategy: DuplicateStrategy;
  imageUploadSettings: ImageUploadSettings;
}
