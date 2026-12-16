//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Box, Button, Stack, Typography} from '@mui/material';
import Image503 from 'assets/image/overcapacity.svg';
import {t} from 'i18next';
import {useNavigate} from 'react-router-dom';

//---------------------------------------------------------
// Component
//---------------------------------------------------------
export default function Page500() {
	const navigate = useNavigate();

	const code = sessionStorage.getItem('error_code');
	const message = sessionStorage.getItem('error_message');

	if (code) {
		sessionStorage.removeItem('error_code');
		sessionStorage.removeItem('error_message');
	}

	return (
		<Box
			sx={{
				width: '100%',
				height: '100%',
				alignItems: 'center',
				justifyContent: 'center',
				display: 'flex',
				flexDirection: 'column'
			}}>
			<Stack
				spacing={2}
				sx={{
					width: '100%',
					maxWidth: '400px',
					alignItems: 'center'
				}}>
				<Box
					component="img"
					src={Image503}
					alt=""
					sx={{
						width: '100%',
						maxWidth: '250px'
					}} />

				<Typography variant="h6" component="h2">{t('LoxiLB Server Down')}</Typography>

				<Typography
					variant="body2"
					sx={{
						whiteSpace: 'pre-wrap',
						textAlign: 'center',
						width: '100%'
					}}>
					{t('This can happen when the LoxiLB is disconnected or internal error. Please wait a moment and try again.')}
				</Typography>

				{code && (
					<Typography
						variant="body2"
						color="error"
						sx={{
							textAlign: 'center',
							width: '100%',
							userSelect: 'text'
						}}>
						{t('Error Code')}: {code}
					</Typography>
				)}

				{message && (
					<Typography
						variant="body2"
						color="error"
						sx={{
							textAlign: 'center',
							width: '100%',
							userSelect: 'text'
						}}>
						{t('Error Message')}: {message}
					</Typography>
				)}

				<Button variant="contained" onClick={() => navigate('/', {replace: true})}>
					{t('Go Home')}
				</Button>
			</Stack>
		</Box>
	);
}
