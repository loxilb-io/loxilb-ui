//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Box, Button, Modal, Stack, Typography} from '@mui/material';
import {useTranslation} from 'react-i18next';

//---------------------------------------------------------
// Constants
//---------------------------------------------------------
const ERROR_TITLE_ID = 'app-error-dialog-title';
const ERROR_BODY_ID = 'app-error-dialog-body';

//---------------------------------------------------------
// Types
//---------------------------------------------------------
interface ErrorPopUpProps {
	isOpen: boolean;
	onClose: () => void;
	title: string;
	mainMessage: string;
	errorData: any;
	buttonText?: string;
}

interface ParsedError {
	primary: string;
	secondary: string;
	code: string;
}

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function ErrorPopUp({ 
	isOpen, 
	onClose, 
	title, 
	mainMessage, 
	errorData, 
	buttonText = 'OK' 
}: ErrorPopUpProps) {
	const {t} = useTranslation();

	const style = {
		position: 'absolute',
		top: '50%',
		left: '50%',
		transform: 'translate(-50%, -50%)',
		width: '500px',
		maxWidth: '90%',
		borderRadius: '8px',
		boxShadow: '0 8px 32px rgba(0, 0, 0, 0.12)',
		padding: '24px',
		bgcolor: 'background.paper',
	};

	// Parse error data into structured format
	const parseErrorData = () => {
		let mainError = 'An unexpected error occurred';
		let errorCode = '';
		let additionalDetails = '';
		
		if (typeof errorData === 'object' && errorData !== null) {
			mainError = errorData.message || errorData.Message || mainError;
			if (errorData.code || errorData.Code) {
				errorCode = errorData.code || errorData.Code;
			}
			if (errorData.details || errorData.Details) {
				additionalDetails = errorData.details || errorData.Details;
			}
		} else if (typeof errorData === 'string') {
			mainError = errorData;
		}
		
		// Parse complex error messages into readable parts
		const parseErrorMessage = (message: string): ParsedError => {
			let primary = message;
			let secondary = '';
			let code = errorCode;
			
			// Extract error code from message
			if (message.includes('Error Code:')) {
				const parts = message.split('Error Code:');
				primary = parts[0].trim();
				const codeStr = parts[1].trim();
				const codeMatch = codeStr.match(/\d+/);
				if (codeMatch) {
					code = codeMatch[0];
				}
			}
			
			// Split on common separators
			if (primary.includes(' OR ')) {
				const orParts = primary.split(' OR ');
				primary = orParts[0].trim();
				secondary = orParts[1].trim();
			} else if (primary.includes(': ')) {
				const colonParts = primary.split(': ');
				if (colonParts.length > 1) {
					primary = colonParts[0].trim();
					secondary = colonParts.slice(1).join(': ').trim();
				}
			}
			
			return { primary, secondary, code };
		};
		
		const parsed = parseErrorMessage(mainError);
		
		return {
			primary: parsed.primary,
			secondary: parsed.secondary,
			code: parsed.code,
			additionalDetails
		};
	};

	const { primary, secondary, code, additionalDetails } = parseErrorData();

	const handleClose = () => {
		onClose();
	};

	return (
		<Modal open={isOpen} onClose={handleClose}>
			{/* MUI's Modal adds no dialog semantics of its own — without these a
			    screen reader announces this as an unnamed group, not as a dialog.
 Same contract the shared PopUp carries; this second copy
			    of the shape was missed then and is pinned by
			    e2e/tests/oam/dialog-contract.spec.ts. */}
			<Box sx={style} role="dialog" aria-modal="true" aria-labelledby={ERROR_TITLE_ID} aria-describedby={ERROR_BODY_ID}>
				<Stack spacing={3}>
					{/* Header with icon */}
					<Box
						sx={{
							display: 'flex',
							alignItems: 'center',
							gap: '12px'
						}}>
						<span style={{ fontSize: '24px' }}>⚠️</span>
						<Typography 
							id={ERROR_TITLE_ID}
							variant="h6"
							component="h2"
							sx={{
								color: 'error.main',
								fontWeight: '600',
								margin: 0
							}}
						>
							{title}
						</Typography>
					</Box>

					{/* Error content */}
					<Box id={ERROR_BODY_ID} sx={{ minHeight: '40px' }}>
						<div style={{ textAlign: 'left' }}>
							{/* Main message */}
							<div style={{ marginBottom: '12px', fontWeight: '500' }}>
								{mainMessage}
							</div>
							
							{/* Primary error */}
							<Box sx={{marginBottom: '8px', color: 'error.main', lineHeight: 1.5}}>
								{primary}
							</Box>

							{/* Secondary error details. Subordinate to the primary line,
							    but an error dialog is exactly where text must stay
							    legible: the muted TEXT token carries that rank at
							    5.48:1, where the old washed-out red sat at 2.6:1. */}
							{secondary && (
								<Box sx={{
									marginBottom: '8px',
									color: 'text.secondary',
									fontSize: '0.9rem',
									lineHeight: 1.4
								}}>
									{secondary}
								</Box>
							)}
							
							{/* Error code and additional details box */}
							{(code || additionalDetails) && (
								<Box sx={{
									fontSize: '0.875rem',
									color: 'text.secondary',
									backgroundColor: 'background.default',
									padding: '12px',
									borderRadius: '4px',
									border: '1px solid',
									borderColor: 'divider'
								}}>
									{code && (
										<div style={{ marginBottom: additionalDetails ? '8px' : '0', fontWeight: '500' }}>
											{t('Error Code')}: {code}
										</div>
									)}
									{additionalDetails && (
										<div style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
											{t('Details')}: {additionalDetails}
										</div>
									)}
								</Box>
							)}
						</div>
					</Box>

					{/* Button */}
					<Box
						sx={{
							display: 'flex',
							justifyContent: 'flex-end',
							paddingTop: '8px'
						}}>
						<Box sx={{
							width: '100px'
						}}>
							{/* `color="error"` rather than a hand-rolled red: the palette
							    token is the one that is contrast-checked, and MUI derives
							    the hover and the label color from it. */}
							<Button
								fullWidth
								variant="contained"
								color="error"
								onClick={handleClose}
								sx={{
									height: '40px',
									textTransform: 'none',
									fontWeight: '500'
								}}
							>
								{buttonText}
							</Button>
						</Box>
					</Box>
				</Stack>
			</Box>
		</Modal>
	);
}