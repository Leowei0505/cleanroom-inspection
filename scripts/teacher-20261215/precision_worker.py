"""Local Vite worker. One length-prefixed image in memory per request."""
import json
import sys
from precision_bench import Inspector


def emit(data):
    print(json.dumps(data, allow_nan=False), flush=True)


if __name__ == '__main__':
    inspector = Inspector()
    emit({'ready': True})
    stream = sys.stdin.buffer
    while header := stream.read(4):
        length = int.from_bytes(header, 'big')
        if not 0 < length <= 20 * 1024 * 1024:
            break
        image = stream.read(length)
        if len(image) != length:
            break
        try:
            decisions, _, elapsed = inspector.inspect(image, check_visibility=True)
            emit({'items': decisions, 'ms': round(elapsed * 1000)})
        except Exception as exc:
            print(type(exc).__name__, str(exc), file=sys.stderr)
            emit({'error': '無法定位或分析照片，請確認全身入鏡。'})
    inspector.pose.det.close()
