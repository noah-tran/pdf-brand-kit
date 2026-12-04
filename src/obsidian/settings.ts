export interface BrandKitSettings {
  kitsRoot: string;
  defaultKit: string;
  offerToStampNewPdfs: boolean;
  outputSuffix: string;
  allowOverwrite: boolean;
  /** Set once the first stamp has been done; hides the margin tip. */
  tipDismissed: boolean;
}

export const DEFAULT_SETTINGS: BrandKitSettings = {
  kitsRoot: 'Brand kits',
  defaultKit: '',
  offerToStampNewPdfs: false,
  outputSuffix: ' (branded)',
  allowOverwrite: false,
  tipDismissed: false,
};
