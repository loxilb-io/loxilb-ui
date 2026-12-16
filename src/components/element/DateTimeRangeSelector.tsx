//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {useEffect, useRef, useState} from 'react';

import {FieldRef, LocalizationProvider} from '@mui/x-date-pickers';
import {AdapterDayjs} from '@mui/x-date-pickers/AdapterDayjs';
import {DateTimePicker} from '@mui/x-date-pickers/DateTimePicker';

import RemoveIcon from '@mui/icons-material/Remove';
import {Box} from '@mui/material';
import dayjs from 'dayjs';
import 'dayjs/locale/ko';
import localeData from 'dayjs/plugin/localeData';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import i18n from 'locales/i18n';

dayjs.extend(localeData);
dayjs.extend(localizedFormat);
dayjs.locale(i18n.language);

//---------------------------------------------------------
// Component
//---------------------------------------------------------
export default function DateTimeRangeSelector(props: {
	startLabel: string;
	endLabel: string;
	start_datetime: string; // ISO string format
	end_datetime: string;
	set_start_datetime_str: Function;
	set_end_datetime_str: Function;
}) {
	const {startLabel, endLabel, start_datetime, end_datetime, set_start_datetime_str, set_end_datetime_str} = props;

	// An empty prop means "no bound", and the picker must render empty to say so.
	// This used to fall back to now-1day/now, which showed a range the caller was
	// not applying — the defaults lived only in this component's local state and
	// were never handed back through set_*_datetime_str (those fire on change
	// only), so the table filtered on an empty range while the UI advertised a
	// one-day window.
	const parseDateTime = (isoString: string) => {
		if (!isoString) return null;
		const parsed = dayjs(isoString);
		return parsed.isValid() ? parsed : null;
	};

	const [start_datetime_js, set_start_datetime_js] = useState<dayjs.Dayjs | null>(parseDateTime(start_datetime));
	const [end_datetime_js, set_end_datetime_js] = useState<dayjs.Dayjs | null>(parseDateTime(end_datetime));

	// props가 변경될 때 상태 업데이트 (빈 값으로 되돌리는 경우 포함)
	useEffect(() => {
		set_start_datetime_js(parseDateTime(start_datetime));
	}, [start_datetime]);

	useEffect(() => {
		set_end_datetime_js(parseDateTime(end_datetime));
	}, [end_datetime]);

	// A picker reports null both when its field is cleared and when one part of a
	// set date is deleted. Only a field with every section empty removes the
	// bound; a partly deleted date keeps the last valid range.
	const startFieldRef = useRef<FieldRef<dayjs.Dayjs | null>>(null);
	const endFieldRef = useRef<FieldRef<dayjs.Dayjs | null>>(null);
	const settleBound = (fieldRef: typeof startFieldRef, shown: dayjs.Dayjs | null, bound: string, setBound: Function) => {
		if (shown !== null || parseDateTime(bound) === null) return;
		const sections = fieldRef.current?.getSections();
		if (sections && sections.every(section => section.value === '')) setBound('');
	};
	const settleStart = () => settleBound(startFieldRef, start_datetime_js, start_datetime, set_start_datetime_str);
	const settleEnd = () => settleBound(endFieldRef, end_datetime_js, end_datetime, set_end_datetime_str);
	// Once the field has rendered a reported null, and on each key and on blur
	// below (deleting the last part of a date reports nothing). Only after the
	// picker's own null: a new bound from the caller must not be settled against
	// the field before it shows it.
	const startReportedNull = useRef(false);
	const endReportedNull = useRef(false);
	useEffect(() => {
		if (startReportedNull.current) {
			startReportedNull.current = false;
			settleStart();
		}
		if (endReportedNull.current) {
			endReportedNull.current = false;
			settleEnd();
		}
	});

	return (
		<LocalizationProvider dateAdapter={AdapterDayjs}>
			<Box
				sx={{
					display: 'flex',
					gap: '10px',
					alignItems: 'center'
				}}>
				<DateTimePicker
					name="start_datetime"
					label={startLabel}
					value={start_datetime_js}
					slotProps={{field: {clearable: true, fieldRef: startFieldRef, onKeyUp: settleStart, onBlur: settleStart}}}
					onChange={newValue => {
						// null is settled by settleBound from the field's sections: a cleared
						// field removes the bound (the old guard swallowed null, so once a
						// range was set there was no way back to "no bound" short of a reload).
						if (!newValue) {
							startReportedNull.current = true;
							set_start_datetime_js(null);
							return;
						}
						if (newValue.isValid()) {
							set_start_datetime_str(newValue.toDate().toISOString());
							set_start_datetime_js(newValue);
						}
					}}
					maxDateTime={end_datetime_js || undefined}
				/>
				<RemoveIcon />
				<DateTimePicker
					name="end_datetime"
					label={endLabel}
					value={end_datetime_js}
					slotProps={{field: {clearable: true, fieldRef: endFieldRef, onKeyUp: settleEnd, onBlur: settleEnd}}}
					onChange={newValue => {
						if (!newValue) {
							endReportedNull.current = true;
							set_end_datetime_js(null);
							return;
						}
						if (newValue.isValid()) {
							set_end_datetime_str(newValue.toDate().toISOString());
							set_end_datetime_js(newValue);
						}
					}}
					minDateTime={start_datetime_js || undefined}
				/>
			</Box>
		</LocalizationProvider>
	);
}
