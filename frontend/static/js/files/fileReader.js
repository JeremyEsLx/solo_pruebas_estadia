// ------------------------------------------------------------------------------------------------------------
// File reader for TXT and Excel (.xlsx) files
// Exposes functions to load, preview, and retrieve batches
// ------------------------------------------------------------------------------------------------------------

let loadedFile = null;
let fileType = null;
let rawData = null;
let activeSheetName = null;
let sheetNames = [];
let batches = [];
let previewEntries = [];

/**
 * Carga un archivo desde el input file
 */
export async function loadFile(file) {
    return new Promise((resolve, reject) => {
        const fileName = file.name.toLowerCase();
        const isExcel = fileName.endsWith('.xlsx') || fileName.endsWith('.xls');

        if (isExcel) {
            const reader = new FileReader();
            reader.onload = function(e) {
                try {
                    const data = new Uint8Array(e.target.result);
                    const workbook = XLSX.read(data, { type: 'array' });
                    
                    fileType = 'xlsx';
                    rawData = workbook;
                    sheetNames = workbook.SheetNames;
                    activeSheetName = sheetNames[0] || null;
                    
                    if (activeSheetName) {
                        updateBatchesFromExcel(activeSheetName);
                    }
                    
                    resolve({
                        type: 'xlsx',
                        sheetNames: sheetNames,
                        activeSheet: activeSheetName
                    });
                } catch (err) {
                    reject(err);
                }
            };
            reader.onerror = reject;
            reader.readAsArrayBuffer(file);
        } else {
            const reader = new FileReader();
            reader.onload = function(e) {
                const text = e.target.result;
                fileType = 'txt';
                rawData = text;
                sheetNames = [];
                activeSheetName = null;
                
                updateBatchesFromTxt(text);
                
                resolve({
                    type: 'txt',
                    sheetNames: [],
                    activeSheet: null
                });
            };
            reader.onerror = reject;
            reader.readAsText(file);
        }
    });
}

function updateBatchesFromTxt(text) {
    const lines = text
        .split('\n')
        .map(line => line.trim())
        .filter(line => line !== '');
    
    batches = lines.map(line => line.split('|').map(x => x.trim()));
    previewEntries = lines;
}

function updateBatchesFromExcel(sheetName) {
    if (!rawData || !sheetName) return;
    
    const sheet = rawData.Sheets[sheetName];
    if (!sheet) return;
    
    const data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    
    let entryColumnIndex = -1;
    let headerRowIndex = -1;
    
    for (let rowIdx = 0; rowIdx < Math.min(data.length, 10); rowIdx++) {
        const row = data[rowIdx];
        if (!row || row.length === 0) continue;
        
        for (let colIdx = 0; colIdx < row.length; colIdx++) {
            const cell = String(row[colIdx] || '').trim();
            if (cell.toLowerCase() === 'entrynumber') {
                entryColumnIndex = colIdx;
                headerRowIndex = rowIdx;
                break;
            }
        }
        if (entryColumnIndex !== -1) break;
    }
    
    if (entryColumnIndex === -1) {
        entryColumnIndex = 0;
        headerRowIndex = -1;
    }
    
    const startRow = headerRowIndex !== -1 ? headerRowIndex + 1 : 0;
    const entries = [];
    for (let rowIdx = startRow; rowIdx < data.length; rowIdx++) {
        const row = data[rowIdx];
        if (!row || row.length === 0) continue;
        const value = String(row[entryColumnIndex] || '').trim();
        if (value !== '') {
            entries.push(value);
        }
    }
    
    batches = entries.map(val => [val]);
    previewEntries = entries;
}

export function setActiveSheet(sheetName) {
    if (fileType !== 'xlsx' || !sheetName) return;
    if (!sheetNames.includes(sheetName)) return;
    
    activeSheetName = sheetName;
    updateBatchesFromExcel(sheetName);
}

export function getBatches() {
    return batches;
}

export function getPreviewEntries() {
    return previewEntries;
}

export function getSheetNames() {
    return sheetNames;
}

export function getFileType() {
    return fileType;
}

export function getActiveSheet() {
    return activeSheetName;
}