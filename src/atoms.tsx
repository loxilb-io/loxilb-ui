//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {createStore} from 'store';
import {IPopupState} from 'types/global';

//---------------------------------------------------------
// Stores
//---------------------------------------------------------
export const is_open_popup_atom = createStore<IPopupState>({is_open: false, title: '', contents: '', yes: '', no: '', handle_yes: () => {}, handle_no: () => {}, disable_yes: false});

export const menu_states_atom = createStore<Record<string, boolean>>({});
