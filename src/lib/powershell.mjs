// Windows keeps the bundled Windows PowerShell 5.1. Other hosts can use PowerShell 7.
export const powerShell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
