import fs from "fs";
import path from "path";

export interface DocxTable {
  title?: string;
  rows: string[][];
}

export interface DocxImage {
  title: string;
  path: string;
  altText?: string;
}

export interface DocxReportSection {
  title: string;
  paragraphs?: string[];
  tables?: DocxTable[];
  images?: DocxImage[];
}

export interface DocxReportModel {
  title: string;
  subtitle?: string;
  generatedAt: string;
  sections: DocxReportSection[];
}

export interface DocxExportResult {
  path: string;
  sizeBytes: number;
  generatedAt: string;
}

interface ZipEntry {
  name: string;
  data: Buffer;
}

interface PreparedImage extends DocxImage {
  relationshipId: string;
  mediaName: string;
  widthEmu: number;
  heightEmu: number;
}

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="1F2937"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:rPr><w:b/><w:sz w:val="34"/><w:szCs w:val="34"/><w:color w:val="111827"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/><w:color w:val="065F46"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/><w:color w:val="374151"/></w:rPr>
  </w:style>
</w:styles>`;

function xmlEscape(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function paragraph(text: string, style?: "Title" | "Heading1" | "Heading2"): string {
  const styleXml = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : "";
  return `<w:p>${styleXml}<w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
}

function tableXml(table: DocxTable): string {
  const rows = table.rows.map((row) => {
    const cells = row.map((cell) => (
      `<w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/></w:tcPr>${paragraph(cell)}</w:tc>`
    )).join("");
    return `<w:tr>${cells}</w:tr>`;
  }).join("");

  return [
    table.title ? paragraph(table.title, "Heading2") : "",
    `<w:tbl>
      <w:tblPr>
        <w:tblStyle w:val="TableGrid"/>
        <w:tblW w:w="0" w:type="auto"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        </w:tblBorders>
      </w:tblPr>
      ${rows}
    </w:tbl>`,
  ].join("");
}

function readPngSize(data: Buffer): { width: number; height: number } | null {
  if (data.length < 24) return null;
  if (data[0] !== 0x89 || data.toString("ascii", 1, 4) !== "PNG") return null;
  return {
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
  };
}

function imageDimensionsEmu(data: Buffer): { widthEmu: number; heightEmu: number } {
  const pngSize = readPngSize(data);
  const maxWidthEmu = Math.round(5.9 * 914400);
  const fallbackHeightEmu = Math.round(3.3 * 914400);
  if (!pngSize || pngSize.width <= 0 || pngSize.height <= 0) {
    return { widthEmu: maxWidthEmu, heightEmu: fallbackHeightEmu };
  }
  const ratio = pngSize.height / pngSize.width;
  return {
    widthEmu: maxWidthEmu,
    heightEmu: Math.max(Math.round(maxWidthEmu * ratio), Math.round(1.8 * 914400)),
  };
}

function imageXml(image: PreparedImage, id: number): string {
  return `<w:p>
    <w:r>
      <w:drawing>
        <wp:inline distT="0" distB="0" distL="0" distR="0"
          xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
          <wp:extent cx="${image.widthEmu}" cy="${image.heightEmu}"/>
          <wp:docPr id="${id}" name="${xmlEscape(image.title)}" descr="${xmlEscape(image.altText ?? image.title)}"/>
          <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
            <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:nvPicPr>
                  <pic:cNvPr id="${id}" name="${xmlEscape(image.mediaName)}"/>
                  <pic:cNvPicPr/>
                </pic:nvPicPr>
                <pic:blipFill>
                  <a:blip r:embed="${image.relationshipId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>
                  <a:stretch><a:fillRect/></a:stretch>
                </pic:blipFill>
                <pic:spPr>
                  <a:xfrm><a:off x="0" y="0"/><a:ext cx="${image.widthEmu}" cy="${image.heightEmu}"/></a:xfrm>
                  <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                </pic:spPr>
              </pic:pic>
            </a:graphicData>
          </a:graphic>
        </wp:inline>
      </w:drawing>
    </w:r>
  </w:p>`;
}

async function prepareImages(model: DocxReportModel): Promise<{ images: PreparedImage[]; mediaEntries: ZipEntry[] }> {
  const images: PreparedImage[] = [];
  const mediaEntries: ZipEntry[] = [];
  let index = 1;

  for (const section of model.sections) {
    for (const image of section.images ?? []) {
      const data = await fs.promises.readFile(image.path).catch(() => null);
      if (!data || data.length === 0) continue;
      const mediaName = `image${index}.png`;
      const dimensions = imageDimensionsEmu(data);
      images.push({
        ...image,
        relationshipId: `rId${index}`,
        mediaName,
        ...dimensions,
      });
      mediaEntries.push({ name: `word/media/${mediaName}`, data });
      index += 1;
    }
  }

  return { images, mediaEntries };
}

function documentXml(model: DocxReportModel, preparedImages: PreparedImage[]): string {
  const imagesByPath = new Map(preparedImages.map((image) => [image.path, image]));
  let imageDocId = 1;
  const body: string[] = [
    paragraph(model.title, "Title"),
    ...(model.subtitle ? [paragraph(model.subtitle)] : []),
    paragraph(`Generated at: ${model.generatedAt}`),
  ];

  for (const section of model.sections) {
    body.push(paragraph(section.title, "Heading1"));
    for (const text of section.paragraphs ?? []) {
      body.push(paragraph(text));
    }
    for (const table of section.tables ?? []) {
      body.push(tableXml(table));
    }
    for (const image of section.images ?? []) {
      const prepared = imagesByPath.get(image.path);
      if (!prepared) {
        body.push(paragraph(`Image unavailable: ${image.title}`));
        continue;
      }
      body.push(paragraph(prepared.title, "Heading2"));
      body.push(imageXml(prepared, imageDocId));
      imageDocId += 1;
    }
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${body.join("\n")}
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="900" w:right="900" w:bottom="900" w:left="900" w:header="450" w:footer="450" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;
}

function documentRelsXml(images: PreparedImage[]): string {
  const rels = images.map((image) => (
    `<Relationship Id="${image.relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${image.mediaName}"/>`
  )).join("\n");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${rels}
</Relationships>`;
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTimestamp(date: Date): { time: number; date: number } {
  const year = Math.max(date.getFullYear(), 1980);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function createZip(entries: ZipEntry[]): Buffer {
  const now = dosTimestamp(new Date());
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf-8");
    const data = entry.data;
    const crc = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(now.time, 10);
    localHeader.writeUInt16LE(now.date, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, name, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(now.time, 12);
    centralHeader.writeUInt16LE(now.date, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, name);

    offset += localHeader.length + name.length + data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, end]);
}

export async function exportEvidenceReportDocx(
  model: DocxReportModel,
  outputPath: string,
): Promise<DocxExportResult> {
  const { images, mediaEntries } = await prepareImages(model);
  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: Buffer.from(CONTENT_TYPES_XML, "utf-8") },
    { name: "_rels/.rels", data: Buffer.from(ROOT_RELS_XML, "utf-8") },
    { name: "word/document.xml", data: Buffer.from(documentXml(model, images), "utf-8") },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(documentRelsXml(images), "utf-8") },
    { name: "word/styles.xml", data: Buffer.from(STYLES_XML, "utf-8") },
    ...mediaEntries,
  ];

  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.promises.writeFile(outputPath, createZip(entries));
  const stats = await fs.promises.stat(outputPath);
  return {
    path: outputPath,
    sizeBytes: stats.size,
    generatedAt: new Date().toISOString(),
  };
}
