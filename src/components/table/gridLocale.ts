//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {GridLocaleText} from '@mui/x-data-grid';
import {jaJP, koKR} from '@mui/x-data-grid/locales';

const LOCALES: Record<string, typeof koKR> = {ko: koKR, ja: jaJP};

// The data grid's own text (pagination, overlays, column menu, filter panel)
// for the operator language. English is the grid's default: undefined.
export function gridLocaleText(language: string): Partial<GridLocaleText> | undefined {
	return LOCALES[language]?.components.MuiDataGrid.defaultProps.localeText;
}
