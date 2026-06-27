"use strict";

const MAX_FILE_SIZE = 100 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(["kml", "kmz"]);

const elements = {
  dropZone: document.querySelector("#drop-zone"),
  fileInput: document.querySelector("#file-input"),
  status: document.querySelector("#status"),
  results: document.querySelector("#results"),
  fileSummary: document.querySelector("#file-summary"),
  existingCount: document.querySelector("#existing-count"),
  newCount: document.querySelector("#new-count"),
  unclassifiedCount: document.querySelector("#unclassified-count"),
  totalCount: document.querySelector("#total-count"),
  classificationNote: document.querySelector("#classification-note"),
  folderTableBody: document.querySelector("#folder-table-body"),
  noFolders: document.querySelector("#no-folders"),
  foldersDescription: document.querySelector("#folders-description"),
  folderSearch: document.querySelector("#folder-search"),
  exportButton: document.querySelector("#export-button"),
  newFileButton: document.querySelector("#new-file-button"),
};

let currentReport = null;

elements.dropZone.addEventListener("click", () => elements.fileInput.click());
elements.dropZone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    elements.fileInput.click();
  }
});

elements.fileInput.addEventListener("change", () => {
  const [file] = elements.fileInput.files;
  if (file) processFile(file);
});

["dragenter", "dragover"].forEach((eventName) => {
  elements.dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.dropZone.classList.add("is-dragging");
  });
});

["dragleave", "drop"].forEach((eventName) => {
  elements.dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.dropZone.classList.remove("is-dragging");
  });
});

elements.dropZone.addEventListener("drop", (event) => {
  const [file] = event.dataTransfer.files;
  if (file) processFile(file);
});

elements.folderSearch.addEventListener("input", () => {
  if (currentReport) renderFolderTable(currentReport.folders);
});

elements.exportButton.addEventListener("click", exportCsv);
elements.newFileButton.addEventListener("click", () => {
  elements.fileInput.value = "";
  elements.status.className = "status";
  elements.status.textContent = "";
  elements.results.hidden = true;
  currentReport = null;
  window.scrollTo({ top: 0, behavior: "smooth" });
  elements.fileInput.click();
});

async function processFile(file) {
  try {
    validateFile(file);
    setStatus("Lendo e analisando o arquivo...", "loading");

    const extension = getExtension(file.name);
    const kmlText =
      extension === "kmz" ? await extractKmlFromKmz(file) : await file.text();
    const report = parseKml(kmlText);

    report.fileName = file.name;
    report.fileSize = file.size;
    currentReport = report;
    renderReport(report);
    setStatus("Arquivo analisado com sucesso.", "success");
  } catch (error) {
    console.error(error);
    currentReport = null;
    elements.results.hidden = true;
    setStatus(error.message || "Não foi possível ler o arquivo.", "error");
  }
}

function validateFile(file) {
  const extension = getExtension(file.name);
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw new Error("Formato inválido. Selecione um arquivo KML ou KMZ.");
  }
  if (file.size > MAX_FILE_SIZE) {
    throw new Error("O arquivo ultrapassa o limite de 100 MB.");
  }
  if (file.size === 0) {
    throw new Error("O arquivo selecionado está vazio.");
  }
}

async function extractKmlFromKmz(file) {
  if (typeof JSZip === "undefined") {
    throw new Error(
      "O leitor de KMZ não foi carregado. Verifique sua conexão e tente novamente.",
    );
  }

  let archive;
  try {
    archive = await JSZip.loadAsync(file);
  } catch {
    throw new Error("O arquivo KMZ está corrompido ou não é um ZIP válido.");
  }

  const kmlEntries = Object.values(archive.files).filter(
    (entry) => !entry.dir && entry.name.toLowerCase().endsWith(".kml"),
  );
  if (!kmlEntries.length) {
    throw new Error("Nenhum arquivo KML foi encontrado dentro do KMZ.");
  }

  const preferredEntry =
    kmlEntries.find(
      (entry) => entry.name.split("/").pop().toLowerCase() === "doc.kml",
    ) || kmlEntries[0];

  return preferredEntry.async("string");
}

function parseKml(kmlText) {
  const xml = new DOMParser().parseFromString(kmlText, "application/xml");
  const parserError = xml.querySelector("parsererror");
  if (parserError) {
    throw new Error("O conteúdo do KML é inválido e não pôde ser interpretado.");
  }

  const folders = [];
  const items = [];
  const root = xml.documentElement;
  const documentNodes = directChildrenByName(root, "Document");

  if (documentNodes.length) {
    documentNodes.forEach((node) => walkContainer(node, [], folders, items, []));
  } else {
    walkContainer(root, [], folders, items, []);
  }

  const unfolderedItems = items.filter((item) => item.folder === "Sem pasta");
  if (unfolderedItems.length) {
    folders.unshift({
      path: "Sem pasta",
      depth: 0,
      ...countByStatus(unfolderedItems),
    });
  }

  if (!items.length) {
    throw new Error(
      "Nenhum ponto foi encontrado. A contagem considera elementos Point do KML.",
    );
  }

  const totals = countByStatus(items);
  return { folders, items, totals };
}

function walkContainer(container, parentPath, folders, items, ancestorRecords) {
  const isFolder = container.localName === "Folder";
  const folderName = isFolder ? directChildText(container, "name") || "Pasta sem nome" : "";
  const currentPath = isFolder ? [...parentPath, folderName] : parentPath;
  let folderRecord = null;

  if (isFolder) {
    folderRecord = {
      path: currentPath.join(" / "),
      depth: currentPath.length - 1,
      existing: 0,
      new: 0,
      unclassified: 0,
      total: 0,
    };
    folders.push(folderRecord);
  }
  const activeRecords = folderRecord
    ? [...ancestorRecords, folderRecord]
    : ancestorRecords;

  directChildrenByName(container, "Placemark").forEach((placemark) => {
    const points = descendantsByName(placemark, "Point");
    if (!points.length) return;

    const placemarkName = directChildText(placemark, "name") || "Poste sem nome";
    const description = directChildText(placemark, "description");
    const classification = classifyItem(currentPath, placemarkName, description);

    points.forEach((point, pointIndex) => {
      const coordinates = directChildText(point, "coordinates");
      const item = {
        name:
          points.length > 1 ? `${placemarkName} (${pointIndex + 1})` : placemarkName,
        folder: currentPath.join(" / ") || "Sem pasta",
        status: classification,
        coordinates,
      };
      items.push(item);
      activeRecords.forEach((record) => incrementCount(record, classification));
    });
  });

  directChildrenByName(container, "Folder").forEach((folder) => {
    walkContainer(folder, currentPath, folders, items, activeRecords);
  });
}

function classifyItem(folderPath, itemName, description) {
  const folderText = normalizeText(folderPath.join(" "));
  const itemText = normalizeText(`${itemName} ${description || ""}`);

  const newPattern =
    /\b(nov[oa]s?|projetad[oa]s?|propost[oa]s?|futur[oa]s?|implant(ar|acao|ados?|adas?)|instal(ar|acao|ados?|adas?)|construir)\b/g;
  const existingPattern =
    /\b(existent(es?)?|atuais?|atual|mantid[oa]s?|permanecer|implantad[oa]s?|instalad[oa]s?)\b/g;

  const newScore =
    countMatches(folderText, newPattern) * 3 + countMatches(itemText, newPattern);
  const existingScore =
    countMatches(folderText, existingPattern) * 3 +
    countMatches(itemText, existingPattern);

  if (newScore > existingScore) return "new";
  if (existingScore > newScore) return "existing";
  return "unclassified";
}

function countMatches(text, pattern) {
  pattern.lastIndex = 0;
  return [...text.matchAll(pattern)].length;
}

function normalizeText(value) {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function countByStatus(items) {
  return items.reduce(
    (totals, item) => {
      incrementCount(totals, item.status);
      return totals;
    },
    { existing: 0, new: 0, unclassified: 0, total: 0 },
  );
}

function incrementCount(target, status) {
  target[status] += 1;
  target.total += 1;
}

function renderReport(report) {
  elements.existingCount.textContent = formatNumber(report.totals.existing);
  elements.newCount.textContent = formatNumber(report.totals.new);
  elements.unclassifiedCount.textContent = formatNumber(
    report.totals.unclassified,
  );
  elements.totalCount.textContent = formatNumber(report.totals.total);
  elements.fileSummary.textContent = `${report.fileName} • ${formatFileSize(
    report.fileSize,
  )} • ${formatNumber(report.folders.length)} pasta(s)`;
  elements.foldersDescription.textContent = `${formatNumber(
    report.folders.length,
  )} pasta(s) encontrada(s). Cada pasta inclui os pontos de suas subpastas.`;

  if (report.totals.unclassified > 0) {
    elements.classificationNote.hidden = false;
    elements.classificationNote.textContent =
      `${formatNumber(report.totals.unclassified)} ponto(s) ficaram sem classificação porque ` +
      'o nome da pasta ou do item não contém termos como “existente”, “atual”, “novo” ou “projetado”.';
  } else {
    elements.classificationNote.hidden = true;
  }

  elements.folderSearch.value = "";
  renderFolderTable(report.folders);
  elements.results.hidden = false;
  requestAnimationFrame(() => {
    elements.results.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function renderFolderTable(folders) {
  const query = normalizeText(elements.folderSearch.value.trim());
  const filteredFolders = folders.filter((folder) =>
    normalizeText(folder.path).includes(query),
  );

  elements.folderTableBody.replaceChildren();
  filteredFolders.forEach((folder) => {
    const row = document.createElement("tr");

    const nameCell = document.createElement("td");
    const nameWrapper = document.createElement("span");
    nameWrapper.className = "folder-name";
    nameWrapper.style.paddingLeft = `${Math.min(folder.depth, 5) * 12}px`;
    nameWrapper.innerHTML =
      '<svg viewBox="0 0 20 16" aria-hidden="true"><path d="M1.5 3.5h6l1.6 2h9.4v8.8H1.5V3.5Z"/></svg>';
    const nameText = document.createElement("span");
    nameText.textContent = folder.path;
    nameWrapper.append(nameText);
    nameCell.append(nameWrapper);
    row.append(nameCell);

    row.append(
      createCountCell(folder.existing, "count-existing"),
      createCountCell(folder.new, "count-new"),
      createCountCell(folder.unclassified, "count-unclassified"),
      createCountCell(folder.total, "count-total"),
    );
    elements.folderTableBody.append(row);
  });

  elements.noFolders.hidden = filteredFolders.length > 0;
  elements.noFolders.textContent = query
    ? "Nenhuma pasta corresponde à busca."
    : "Nenhuma pasta encontrada.";
}

function createCountCell(value, className) {
  const cell = document.createElement("td");
  cell.className = className;
  cell.textContent = formatNumber(value);
  return cell;
}

function exportCsv() {
  if (!currentReport) return;

  const header = [
    "Pasta",
    "Postes existentes",
    "Novos postes",
    "Não classificados",
    "Total",
  ];
  const rows = currentReport.folders.map((folder) => [
    folder.path,
    folder.existing,
    folder.new,
    folder.unclassified,
    folder.total,
  ]);
  rows.push([
    "TOTAL GERAL",
    currentReport.totals.existing,
    currentReport.totals.new,
    currentReport.totals.unclassified,
    currentReport.totals.total,
  ]);

  const csv = [header, ...rows]
    .map((row) => row.map(escapeCsvValue).join(";"))
    .join("\r\n");
  const blob = new Blob([`\uFEFF${csv}`], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const baseName = currentReport.fileName.replace(/\.(kml|kmz)$/i, "");
  link.href = url;
  link.download = `resumo-postes-${baseName}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function escapeCsvValue(value) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function setStatus(message, type) {
  elements.status.textContent = message;
  elements.status.className = `status is-visible is-${type}`;
}

function getExtension(fileName) {
  return fileName.split(".").pop().toLowerCase();
}

function formatNumber(value) {
  return new Intl.NumberFormat("pt-BR").format(value);
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function directChildrenByName(node, localName) {
  return Array.from(node.children).filter(
    (child) => child.localName === localName,
  );
}

function descendantsByName(node, localName) {
  return Array.from(node.getElementsByTagNameNS("*", localName));
}

function directChildText(node, localName) {
  const child = directChildrenByName(node, localName)[0];
  return child ? child.textContent.trim() : "";
}
