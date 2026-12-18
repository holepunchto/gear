// @ts-nocheck
import b4a from 'b4a';

export const PASSWORD = 'correct horse battery staple';

const BLOBS = [
	'AQAAAAIAAAAAAAAAQAAAAAA6gyKgxxZPUd+tugL/xRrNviOI3ITDw/P+0nSNzpCVM2gCRQx8NaOCur/2h69UKs/9BbF0Qm9yZLwE2zrpShP9cZHSRxGgbF8JCdyDlercJbEj426a2MsFqo2wNkq7fBjvi7PgtEQHi/5YWXkXYRU6KTyuIRPWrj0Fl25Tfw0nw3vcwQO+yDCfME/c17VzHyeiHVbuxSO/7DzyOtlSYIZJv9OkTwbPgKuZ',
	'AQAAAAIAAAAAAAAAQAAAAAC/6SH8OhYmFqvoemEzVXGYzi6JMBO7ReYhQjcsRroPC2hifPjM+R2OsyS0dycZkHz/WdGMCEJr1Kazj3MQ/OkLEXnKQcwWK6CxSqMzdn1i7+VVvtCVA31CfuXvipkcYNblli8D6g3AKPvYaZggbslUBMSswSdPryg8xIGbD8Z8vf+uuxB0kBmdAGTq755ZSNuvMmqO3KDVi8MVJaiNbHOnMKsrODylRunC'
];

export function signingBlob(n = 0) {
	return b4a.from(BLOBS[n], 'base64');
}
