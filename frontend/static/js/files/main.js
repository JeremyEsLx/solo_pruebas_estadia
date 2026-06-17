// ------------------------------------------------------------------------------------------------------------
// Main controller of the application
// ------------------------------------------------------------------------------------------------------------

import { setProject } from "./state.js";
import {
    loadFile,
    getBatches,
    getPreviewEntries,
    getSheetNames,
    setActiveSheet,
    getFileType,
    getActiveSheet
} from "./fileReader.js";
import {
    searchByEntry,
    getDocumentsByFile,
    getDocumentBinary
} from "./api.js";

import {
    setEntryStage,
    setEntryProgress,
    setEntryError,
    setEntryDone
} from "./status.js";

import { autoDownloadBatch } from "./zipManager.js";
import { sanitize } from "./utils.js";
import { initPagination } from "./paginacion.js";
import { startTimer, stopTimer } from "./timer.js";
import { generateGroupedDocuments } from "./documentOrganizer.js";

// PARA FILTRACIONES
// ==============================
// LISTA DE DOCUMENTOS PERMITIDOS
// ==============================
const ALLOWED_DOCUMENTS = [
    "DROP BALL / IRC",
    "CARRIER CERTIFICATE", 
    "7501",
    "3461",
    "AIR WAY BILL",
    "DROP BALL CERTIFICATE",
    "PACKING LIST",
    "IRC CERTIFICATE",
    "POD",
    // "COMMERCIAL INVOICE",
    "CERTIFICATE OF ORIGIN",
    "UNASSIGNED"
];

// Crear un Set para búsqueda rápida (case insensitive)
const ALLOWED_DOCUMENTS_SET = new Set(ALLOWED_DOCUMENTS.map(d => d.toUpperCase().trim()));
// FINALIZAR FILTROS

$(document).ready(function () {
    
    // ==============================
    // PROJECT KEY 
    function getProjectKey() {

        const text = $("#projectSelect option:selected").text();

        if (text.includes("US")) return "US";
        if (text.includes("Oakley")) return "Oakley";

        return text.split("-")[0].trim();
    }

    // ==============================
    // GET JSON STATUS
    async function checkEntryStatus(entryId) {

        const res = await fetch("/api/check-entry-all/", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                entry: entryId
            })
        });

        return await res.json();
    }

    // ==============================
    // SAVE STATUS 
    async function markEntry(entryId, projectKey, status) {

        await fetch("/api/mark-entry/", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                entry: entryId,
                project: projectKey,
                status: status
            })
        });
    }

    // ==============================
    // INIT PROJECT 
    setProject(
        $("#projectSelect").val(),
        $("#projectSelect option:selected").text()
    );

    $("#projectSelect").on("change", function () {

        const id = $(this).val();

        const name = $("#projectSelect option:selected").text()
            .replace(/\s+/g, "_")
            .replace(/[^a-zA-Z0-9_]/g, "");

        setProject(id, name);
    });

    // ==============================
    // FILE LOAD AND PREVIEW
    // ==============================
    $("#entryFile").on("change", async function () {
        const file = this.files[0];
        if (!file) {
            $("#fileName").text("No file selected");
            $("#filePreviewSection").hide();
            return;
        }

        $("#fileName").text(file.name);

        try {
            // Cargar el archivo usando el nuevo fileReader
            const result = await loadFile(file);
            const fileType = getFileType();
            const sheetNames = getSheetNames();

            // Mostrar sección de preview
            $("#filePreviewSection").show();

            // Configurar selector de hojas (solo para Excel)
            if (fileType === 'xlsx' && sheetNames.length > 0) {
                const $selector = $("#sheetSelector");
                $selector.empty();
                sheetNames.forEach(name => {
                    $selector.append(`<option value="${name}">${name}</option>`);
                });
                $selector.val(getActiveSheet());
                $selector.show();
                // Habilitar cambio de hoja
                $selector.off("change").on("change", function() {
                    const sheet = $(this).val();
                    setActiveSheet(sheet);
                    updatePreviewUI();
                });
            } else {
                $("#sheetSelector").hide();
            }

            // Actualizar UI de preview
            updatePreviewUI();

        } catch (err) {
            console.error("Error al cargar archivo:", err);
            alert("No se pudo leer el archivo. Asegúrate de que sea un TXT o XLSX válido.");
            $("#filePreviewSection").hide();
        }
    });

    // Función para actualizar la previsualización
    function updatePreviewUI() {
        const entries = getPreviewEntries();
        const total = entries.length;
        const fileType = getFileType();

        $("#entryCount").text(`${total} entries`);

        const $tbody = $("#previewBody");
        if (total === 0) {
            $tbody.html(`<tr><td colspan="2" style="padding: 16px; text-align: center; color: var(--text-muted);">No entries found</td></tr>`);
            return;
        }

        let html = '';
        const maxDisplay = 100; // Mostrar hasta 100 líneas para no saturar
        const displayEntries = entries.slice(0, maxDisplay);

        displayEntries.forEach((entry, index) => {
            const displayValue = entry;
            html += `<tr>
                <td>${index + 1}</td>
                <td>${escapeHtml(displayValue)}</td>
            </tr>`;
        });

        if (entries.length > maxDisplay) {
            html += `<tr><td colspan="2" style="padding: 8px 12px; text-align: center; color: var(--text-muted);">... and ${entries.length - maxDisplay} more</td></tr>`;
        }

        $tbody.html(html);
    }

    // Función de escape (para evitar XSS)
    function escapeHtml(str) {
        if (!str) return '';
        return String(str).replace(/[&<>"]/g, function(m) {
            if (m === '&') return '&amp;';
            if (m === '<') return '&lt;';
            if (m === '>') return '&gt;';
            if (m === '"') return '&quot;';
            return m;
        });
    }

    // ==============================
    // MAIN PROCESS 
    $("#groupsBtn").click(async function () {
        const folderDate = $("#folderDate").val();

        // 🚨 HARD BLOCK (no date = stop EVERYTHING)
        if (!folderDate) {
            alert("Please select a folder date before searching.");
            $("#folderDate").focus();
            return;
        }

        // Obtener los batches desde el fileReader (ya cargado)
        const batches = getBatches();
        if (!batches || batches.length === 0) {
            alert("No entries loaded. Please select a valid file first.");
            return;
        }

        startTimer();

        const startTime = performance.now();

        const projectKey = getProjectKey();

        $("#output").html("Loading...");

        try {

            initPagination(batches);

            const allResults = [];

            // ###### LOOP-----------------------
            for (let b = 0; b < batches.length; b++) {

                const batchEntries = batches[b];
                let entryCounter = 1;

                let zipCounter = 1;
                let processedCount = 0;

                let zip = new JSZip();

                let batchResult = {
                    batchIndex: zipCounter,
                    zip: zip,
                    entries: []
                };

                for (let entry of batchEntries) {

                    const entryId = sanitize(entry);

                    try {
                        setEntryStage(entryId, "Searching...", entryCounter);

                        // ==============================
                        // GET JSON STATUS 
                        const statusData =
                            await checkEntryStatus(entryId) || {};

                        const projectStatus =
                            statusData?.[projectKey] ?? null;

                        const otherProjectKey =
                            projectKey === "US"
                                ? "Oakley"
                                : "US";

                        const otherStatus =
                            statusData?.[otherProjectKey] ?? null;

                        const entryExistsInJson =
                            statusData &&
                            (
                                statusData.US !== undefined ||
                                statusData.Oakley !== undefined
                            );

                        // ==============================
                        // ALREADY SUCCESS 
                        if (projectStatus === true) {
                            setEntryDone(entryId, entryCounter);
                            entryCounter++;
                            continue;
                        }

                        // ==============================
                        // PREVIOUSLY FAILED 
                        if (projectStatus === false) {
                            setEntryError(
                                entryId,
                                "Previously failed download ❌",
                                entryCounter
                            );
                            entryCounter++;
                            continue;
                        }

                        // ==============================
                        // SEARCH API (returns results for both projects)
                        const searchResult = await searchByEntry(entry);

                        if (!searchResult || searchResult.length === 0) {

                            if (entryExistsInJson) {
                                setEntryError(
                                    entryId,
                                    "File exists but failed in this project",
                                    entryCounter
                                );
                            } else {
                                setEntryError(
                                    entryId,
                                    "No file in project",
                                    entryCounter
                                );
                            }

                            await markEntry(entryId, projectKey, false);
                            entryCounter++;
                            continue;
                        }

                        // ==============================
                        // FALLBACK LOGIC: try selected project, then the other
                        const selectedProjectId = $("#projectSelect").val();      // "1" or "13"
                        const otherProjectId = selectedProjectId === "1" ? "13" : "1";

                        const findByProjectId = (projId) => {
                            return searchResult.find(r => String(r.projectId || r.ProjectId || "") === projId);
                        };

                        let actualProjectKey = null;   // will be "US" or "Oakley"
                        let fileId = null;

                        // Try selected project first
                        let result = findByProjectId(selectedProjectId);
                        if (result) {
                            actualProjectKey = projectKey;   // from outer scope (selected project key)
                            fileId = result.fileId || result.FileId;
                            setEntryStage(entryId, `Found in ${actualProjectKey}`, entryCounter);
                        } else {
                            // Fallback to the other project
                            result = findByProjectId(otherProjectId);
                            if (result) {
                                actualProjectKey = otherProjectId === "1" ? "US" : "Oakley";
                                fileId = result.fileId || result.FileId;
                                setEntryStage(entryId, `⚠️ Found in ${actualProjectKey} (fallback)`, entryCounter);
                            } else {
                                // Not found in either project
                                if (entryExistsInJson) {
                                    setEntryError(
                                        entryId,
                                        "File exists but failed in this project",
                                        entryCounter
                                    );
                                } else {
                                    setEntryError(
                                        entryId,
                                        "No file in project",
                                        entryCounter
                                    );
                                }
                                await markEntry(entryId, projectKey, false);
                                entryCounter++;
                                continue;
                            }
                        }

                        // ==============================
                        // PROCEED WITH THE ACTUAL PROJECT (selected or fallback)
                        setEntryStage(
                            entryId,
                            `FileID: ${fileId}`,
                            entryCounter
                        );

                        const documents = await getDocumentsByFile(fileId);

                        // FILTRO PARA QUE DESCARGUEN SIN PROBLEMA LAS COSAS
                        const filteredDocuments = documents.filter(doc => {
                            const divider = doc.divider || "";
                            const dividerUpper = divider.toUpperCase().trim();
                            const isAllowed = ALLOWED_DOCUMENTS_SET.has(dividerUpper);
                            
                            if (!isAllowed) {
                                console.log(`❌ Excluyendo: "${divider}" (ID: ${doc.documentId})`);
                            }
                            
                            return isAllowed;
                        });

                        console.log(`📊 ${entry}: ${documents.length} total → ${filteredDocuments.length} permitidos`);
                        
                        console.log("=================================");
                        console.log(`ENTRY: ${entry}`);
                        console.log(`FILE ID: ${fileId}`);
                        console.log(`📄 Total documentos: ${documents.length}`);
                        console.log(`✅ Documentos a procesar: ${filteredDocuments.length}`);
                        console.table(
                            filteredDocuments.map(d => ({
                                documentId: d.documentId,
                                divider: d.divider,
                                sortOrder: d.sortOrder
                            }))
                        );

                        setEntryStage(
                            entryId,
                            `Documentos: ${filteredDocuments.length} (de ${documents.length})`,
                            entryCounter
                        );

                        const folder = zip.folder(entry);

                        let docsList = [];

                        // ==============================
                        // DOCUMENT LOOP 
                        for (let i = 0; i < filteredDocuments.length; i++) {

                            const doc = filteredDocuments[i];

                            const documentId =
                                doc.documentId ||
                                doc.DocumentId;

                            setEntryProgress(
                                entryId,
                                entry,
                                fileId,
                                i + 1,
                                filteredDocuments.length,
                                documentId,
                                entryCounter
                            );

                            docsList.push({
                                documentId
                            });
                        }

                        // ==============================
                        // GENERATE PDFs 
                        await generateGroupedDocuments(
                            folder,
                            filteredDocuments,
                            getDocumentBinary,
                            entry,
                            entryId
                        );

                        batchResult.entries.push({
                            entry,
                            fileId,
                            docs: docsList
                        });

                        setEntryDone(entryId, entryCounter);

                        processedCount++;
                        entryCounter++;

                        // ==============================
                        // ZIP EVERY 2 ENTRIES 
                        if (processedCount % 1 === 0) {

                            allResults.push(batchResult);

                            const shouldZip =
                                $("#zipToggle").is(":checked");

                            if (shouldZip) {

                                // ==============================
                                // DOWNLOAD ZIP 
                                await autoDownloadBatch(
                                    batchResult
                                );

                                // ==============================
                                // SAVE SUCCESS AFTER DOWNLOAD 
                                for (
                                    const zipEntry
                                    of batchResult.entries
                                ) {

                                    await markEntry(
                                        sanitize(zipEntry.entry),
                                        actualProjectKey,   // ← use actual project key
                                        true
                                    );
                                }
                            }

                            zipCounter++;

                            zip = new JSZip();

                            batchResult = {
                                batchIndex: zipCounter,
                                zip: zip,
                                entries: []
                            };
                        }

                    } catch (err) {

                        console.error(err);

                        // ==============================
                        // PAGE REFRESH / TAB CLOSE 
                        if (
                            err.name === "AbortError" ||
                            err.message?.includes("Failed to fetch")
                        ) {

                            setEntryError(
                                entryId,
                                "Process interrupted",
                                entryCounter
                            );

                            entryCounter++;
                            continue;
                        }
                        setEntryError(
                            entryId,
                            "Request failed",
                            entryCounter
                        );

                        // Use actualProjectKey if we have it, otherwise fall back to selected projectKey
                        const projectToMark = (typeof actualProjectKey !== 'undefined' && actualProjectKey) ? actualProjectKey : projectKey;
                        await markEntry(
                            entryId,
                            projectToMark,
                            false
                        );
                        entryCounter++;
                    }
                }

                // ==============================
                // FINAL ZIP 
                if (batchResult.entries.length > 0) {

                    allResults.push(batchResult);

                    const shouldZip =
                        $("#zipToggle").is(":checked");

                    if (shouldZip) {

                        // ==============================
                        // DOWNLOAD ZIP 
                        await autoDownloadBatch(batchResult);

                        // ==============================
                        // SAVE SUCCESS AFTER DOWNLOAD 
                        for (
                            const zipEntry
                            of batchResult.entries
                        ) {

                            await markEntry(
                                sanitize(zipEntry.entry),
                                actualProjectKey,   // ← use actual project key
                                true
                            );
                        }
                    }
                }
            }

            // ##### LOOP END -----------------------------

            const endTime = performance.now();

            stopTimer();

            const durationMs =
                endTime - startTime;

            const seconds =
                Math.floor(
                    (durationMs / 1000) % 60
                );

            const minutes =
                Math.floor(
                    (durationMs / (1000 * 60)) % 60
                );

            // $("#output").append(
            //     `<br><br>⏱ Finished in ${minutes} min ${seconds} sec`
            // );

        } catch (err) {

            console.error(err);

            stopTimer();

            $("#output").html(
                "Error processing file."
            );
        }
    });
});