"""Generate deterministic, synthetic Office, PDF and scanned PDF fixtures."""

import random
import zipfile


MIB = 1024 * 1024


def payload(stream, size, seed):
    source = random.Random(seed)
    while size:
        chunk = min(size, MIB)
        stream.write(source.randbytes(chunk))
        size -= chunk


def office(path, kind, size, seed):
    office_ns = 'http://schemas.openxmlformats.org'
    rel_ns = f'{office_ns}/officeDocument/2006/relationships'
    if kind == 'docx':
        main, part = 'word/document.xml', 'word'
        content = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
        xml = f'<w:document xmlns:w="{office_ns}/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>WorkPack M0</w:t></w:r></w:p></w:body></w:document>'
        extras = {}
    else:
        main, part = 'xl/workbook.xml', 'xl'
        content = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'
        xml = f'<workbook xmlns="{office_ns}/spreadsheetml/2006/main" xmlns:r="{rel_ns}"><sheets><sheet name="M0" sheetId="1" r:id="rId1"/></sheets></workbook>'
        extras = {
            'xl/_rels/workbook.xml.rels': f'<Relationships xmlns="{office_ns}/package/2006/relationships"><Relationship Id="rId1" Type="{rel_ns}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
            'xl/worksheets/sheet1.xml': f'<worksheet xmlns="{office_ns}/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>WorkPack M0</t></is></c></row></sheetData></worksheet>',
        }
    sheet_type = '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' if extras else ''
    with zipfile.ZipFile(path, 'w', compression=zipfile.ZIP_STORED) as archive:
        archive.writestr('[Content_Types].xml', f'<Types xmlns="{office_ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/{main}" ContentType="{content}"/>{sheet_type}</Types>')
        archive.writestr('_rels/.rels', f'<Relationships xmlns="{office_ns}/package/2006/relationships"><Relationship Id="rId1" Type="{rel_ns}/officeDocument" Target="{main}"/></Relationships>')
        archive.writestr(main, xml)
        for name, value in extras.items():
            archive.writestr(name, value)
        with archive.open(f'{part}/media/m0.bin', 'w') as destination:
            payload(destination, size, seed)


def pdf(path, scan, size, seed):
    dimension = 1024
    rows = max(1, size // (dimension * 3))
    stream_size = dimension * rows * 3 if scan else size
    page = b'q 590 0 0 830 0 0 cm /Im0 Do Q' if scan else b'BT /F1 18 Tf 40 790 Td (WorkPack M0) Tj ET'
    resources = '<< /XObject << /Im0 5 0 R >> >>' if scan else '<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>'
    attachment = '' if scan else ' /Names << /EmbeddedFiles << /Names [(fixture.bin) << /Type /Filespec /F (fixture.bin) /EF << /F 5 0 R >> >>] >> >>'
    content_type = f'/Type /XObject /Subtype /Image /Width {dimension} /Height {rows} /ColorSpace /DeviceRGB /BitsPerComponent 8' if scan else '/Type /EmbeddedFile'
    objects = [
        f'<< /Type /Catalog /Pages 2 0 R{attachment} >>'.encode(),
        b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources {resources} /Contents 4 0 R >>'.encode(),
        f'<< /Length {len(page)} >>\nstream\n'.encode() + page + b'\nendstream',
    ]
    with path.open('wb') as target:
        target.write(b'%PDF-1.5\n%\xe2\xe3\xcf\xd3\n')
        offsets = []
        for n, value in enumerate(objects, 1):
            offsets.append(target.tell())
            target.write(f'{n} 0 obj\n'.encode() + value + b'\nendobj\n')
        offsets.append(target.tell())
        target.write(f'5 0 obj\n<< {content_type} /Length {stream_size} >>\nstream\n'.encode())
        payload(target, stream_size, seed)
        target.write(b'\nendstream\nendobj\n')
        xref = target.tell()
        lines = ''.join(f'{offset:010d} 00000 n \n' for offset in offsets)
        target.write(f'xref\n0 6\n0000000000 65535 f \n{lines}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode())


def make_fixture(target, kind, size, seed):
    if kind in ('docx', 'xlsx'):
        office(target, kind, size, seed)
    else:
        pdf(target, kind == 'scan', size, seed)
