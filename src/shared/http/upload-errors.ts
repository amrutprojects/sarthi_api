import type multer from 'multer';

/*
 * Plain sentences for the upload parser's refusals, so no screen ever shows multer's own wording
 * ("Unexpected field", "Field value too long"). Each upload route keeps its own sentence for the cases it
 * words more precisely (a file over its size limit names the limit); everything else comes from here.
 */
export const UPLOAD_MESSAGES = {
  MALFORMED: 'The upload could not be read. Reload the page and attach the file again.',
  ONE_FILE: 'Attach one file only.',
  TOO_LARGE: 'The file is too large. Choose a smaller file and try again.',
} as const;

const BY_CODE: Record<multer.ErrorCode, string> = {
  LIMIT_PART_COUNT: 'The upload has too many parts. Attach fewer files and try again.',
  LIMIT_FILE_SIZE: UPLOAD_MESSAGES.TOO_LARGE,
  LIMIT_FILE_COUNT: 'Too many files were attached. Attach fewer files and try again.',
  LIMIT_FIELD_KEY: UPLOAD_MESSAGES.MALFORMED,
  LIMIT_FIELD_VALUE: 'Some of the details sent with the file are too long. Shorten them and try again.',
  LIMIT_FIELD_COUNT: UPLOAD_MESSAGES.MALFORMED,
  LIMIT_UNEXPECTED_FILE: 'A file was attached in a place that does not accept it. Reload the page and attach the file again.',
  MISSING_FIELD_NAME: UPLOAD_MESSAGES.MALFORMED,
};

export const uploadErrorMessage = (err: multer.MulterError): string => BY_CODE[err.code] ?? UPLOAD_MESSAGES.MALFORMED;
