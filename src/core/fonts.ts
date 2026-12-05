// The standard PDF fonts a kit can name, shared by the stamp and the cover page. PURE.
import { StandardFonts } from '@cantoo/pdf-lib';
import type { KitFont } from './types';

export const FONT_NAMES: Record<KitFont, { regular: StandardFonts; bold: StandardFonts }> = {
  helvetica: { regular: StandardFonts.Helvetica, bold: StandardFonts.HelveticaBold },
  times: { regular: StandardFonts.TimesRoman, bold: StandardFonts.TimesRomanBold },
  courier: { regular: StandardFonts.Courier, bold: StandardFonts.CourierBold },
};
