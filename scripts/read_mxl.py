"""Read the primary score from a MusicXML archive without extracting any files."""
import sys
from pathlib import Path
from zipfile import BadZipFile, ZipFile
from xml.etree import ElementTree


def read_score(path, max_score_bytes=4 * 1024 * 1024):
    with ZipFile(path) as archive:
        container = archive.getinfo('META-INF/container.xml')
        if container.file_size > 64 * 1024:
            raise ValueError('MXL 的描述文件过大')
        root = ElementTree.fromstring(archive.read(container))
        rootfiles = root.findall('.//{*}rootfile')
        score = next((node for node in rootfiles
                      if node.get('media-type') == 'application/vnd.recordare.musicxml+xml'), None)
        if score is None:
            score = next(iter(rootfiles), None)
        if score is None or not score.get('full-path'):
            raise ValueError('MXL 未声明主谱文件')
        member = archive.getinfo(score.get('full-path'))
        if member.file_size > max_score_bytes:
            raise ValueError('请选择主谱文件不超过 4 MB 的 MXL')
        return archive.read(member)


if __name__ == '__main__':
    try:
        sys.stdout.buffer.write(read_score(Path(sys.argv[1])))
    except (BadZipFile, KeyError, OSError, RuntimeError, ValueError, ElementTree.ParseError) as error:
        sys.exit(f'无法读取 MXL：{error}')
