// Grolo watermarking, applied in postprocess inside the Kaggle notebooks
// (the only place the finished media exists before delivery).
//
// Tasteful by design: a small semi-transparent dark pill with white text
// in the bottom-right corner (~4% of frame height), plus container
// metadata flagging the file as Grolo-generated. Optional Settings toggle,
// default on: when enabled the appended postprocess cell scans
// /kaggle/working for MP4s and fails the run rather than deliver an
// unwatermarked clip; explicit off omits the cell. Stillmin images get
// the same pill ("Grolo Stillmin") + PNG chunks when enabled.

export const GROLO_WATERMARK_TEXT = 'Grolo';
export const STILLMIN_WATERMARK_TEXT = 'Grolo Stillmin';
export const GROLO_WATERMARK_METADATA = 'Generated with Grolo (Axlion)';

// Shared PIL helpers, as Python source lines for notebook injection.
function watermarkHelperPython() {
  return [
    'def _grolo_font(_size):',
    '    from PIL import ImageFont',
    '    _candidates = [',
    '        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",',
    '        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",',
    '        "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",',
    '    ]',
    '    try:',
    '        import matplotlib as _mpl, os as _os2',
    '        _candidates.append(_os2.path.join(_os2.path.dirname(_mpl.__file__),',
    '                                          "mpl-data", "fonts", "ttf", "DejaVuSans-Bold.ttf"))',
    '    except Exception:',
    '        pass',
    '    for _path in _candidates:',
    '        try:',
    '            return ImageFont.truetype(_path, _size)',
    '        except Exception:',
    '            continue',
    '    try:',
    '        return ImageFont.load_default(size=_size)',
    '    except TypeError:',
    '        return ImageFont.load_default()',
    '',
    'def _grolo_watermark_overlay(_width, _height, _label):',
    '    """Small semi-transparent pill, sized to the frame. Tasteful, not a billboard."""',
    '    from PIL import Image, ImageDraw',
    '    _font_size = max(13, min(30, round(min(_width, _height) * 0.042)))',
    '    _font = _grolo_font(_font_size)',
    '    _probe = ImageDraw.Draw(Image.new("RGBA", (4, 4)))',
    '    _bbox = _probe.textbbox((0, 0), _label, font=_font)',
    '    _text_w, _text_h = _bbox[2] - _bbox[0], _bbox[3] - _bbox[1]',
    '    _pad_x, _pad_y = round(_font_size * 0.55), round(_font_size * 0.34)',
    '    _pill = Image.new("RGBA", (_text_w + 2 * _pad_x, _text_h + 2 * _pad_y), (0, 0, 0, 0))',
    '    _draw = ImageDraw.Draw(_pill)',
    '    _draw.rounded_rectangle([0, 0, _pill.width - 1, _pill.height - 1],',
    '                            radius=_pill.height // 2, fill=(12, 12, 16, 72))',
    '    _draw.text((_pad_x - _bbox[0], _pad_y - _bbox[1]), _label,',
    '               font=_font, fill=(255, 255, 255, 184))',
    '    return _pill',
    '',
    'def _grolo_watermark_margin(_width, _height):',
    '    return max(10, min(24, round(min(_width, _height) * 0.025)))',
    '',
    'def _grolo_watermark_image(_image, _label):',
    '    _base = _image.convert("RGBA")',
    '    _pill = _grolo_watermark_overlay(_base.width, _base.height, _label)',
    '    _margin = _grolo_watermark_margin(_base.width, _base.height)',
    '    _base.alpha_composite(_pill, (_base.width - _pill.width - _margin,',
    '                                  _base.height - _pill.height - _margin))',
    '    return _base.convert("RGB")',
    '',
  ];
}

/** Python lines Stillmin runs before saving its PNG. */
export function stillminWatermarkPython() {
  return watermarkHelperPython();
}

/**
 * Postprocess cell appended to the Grolo notebook: watermark EVERY mp4
 * under /kaggle/working (raw segments, stitched, audio mux — whatever the
 * generation cells produced), flag each with container metadata, and fail
 * closed if any clip cannot be watermarked, so an unwatermarked video is
 * never delivered. Already-flagged clips are skipped, so a re-run of the
 * cell never double-watermarks.
 */
export function buildGroloWatermarkCell() {
  return [
    '# Axlion Grolo watermark — injected by grolo-submit, runs last.',
    '# Every MP4 output gets a tasteful bottom-right "Grolo" pill plus',
    '# container metadata. Fails closed: no unwatermarked delivery.',
    'import json as _wm_json, os as _wm_os, subprocess as _wm_sp',
    '',
    ...watermarkHelperPython(),
    `_WM_LABEL = "${GROLO_WATERMARK_TEXT}"`,
    `_WM_METADATA = "${GROLO_WATERMARK_METADATA}"`,
    '_wm_root = "/kaggle/working"',
    '_wm_videos = sorted(',
    '    _wm_os.path.join(_dir, _name)',
    '    for _dir, _dirs, _files in _wm_os.walk(_wm_root)',
    '    for _name in _files',
    '    if _name.lower().endswith(".mp4")',
    '    and not _name.lower().endswith(".grolo-watermarking.mp4"))',
    '_wm_report = {"watermark": _WM_LABEL, "position": "bottom-right", "files": []}',
    '_wm_overlays = {}',
    'for _wm_path in _wm_videos:',
    '    _wm_entry = {"file": _wm_os.path.relpath(_wm_path, _wm_root)}',
    '    try:',
    '        _probe = _wm_sp.run(',
    '            ["ffprobe", "-v", "error", "-select_streams", "v:0",',
    '             "-show_entries", "stream=width,height",',
    '             "-show_entries", "format_tags=comment,grolo_watermark",',
    '             "-of", "json", _wm_path],',
    '            capture_output=True, text=True, timeout=120)',
    '        _info = _wm_json.loads(_probe.stdout or "{}")',
    '        _stream = (_info.get("streams") or [{}])[0]',
    '        _tags = {str(_k).lower(): str(_v) for _k, _v in',
    '                 ((_info.get("format") or {}).get("tags") or {}).items()}',
    '        if _tags.get("grolo_watermark") == _WM_LABEL or _WM_METADATA in _tags.get("comment", ""):',
    '            _wm_entry["status"] = "already-watermarked"',
    '            _wm_report["files"].append(_wm_entry)',
    '            continue',
    '        _w, _h = int(_stream["width"]), int(_stream["height"])',
    '        if (_w, _h) not in _wm_overlays:',
    '            _wm_png = "/tmp/grolo-watermark-" + str(_w) + "x" + str(_h) + ".png"',
    '            _grolo_watermark_overlay(_w, _h, _WM_LABEL).save(_wm_png)',
    '            _wm_overlays[(_w, _h)] = _wm_png',
    '        _margin = _grolo_watermark_margin(_w, _h)',
    '        _tmp = _wm_path + ".grolo-watermarking.mp4"',
    '        _filter = ("[0:v][1:v]overlay=W-w-" + str(_margin) + ":H-h-" + str(_margin)',
    '                   + ":format=auto,format=yuv420p[v]")',
    '        _run = _wm_sp.run(',
    '            ["ffmpeg", "-y", "-v", "error", "-i", _wm_path,',
    '             "-i", _wm_overlays[(_w, _h)], "-filter_complex", _filter,',
    '             "-map", "[v]", "-map", "0:a?", "-map_metadata", "0",',
    '             "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",',
    '             "-c:a", "copy",',
    '             "-metadata", "comment=" + _WM_METADATA,',
    '             "-metadata", "grolo_watermark=" + _WM_LABEL,',
    '             "-movflags", "+faststart+use_metadata_tags", _tmp],',
    '            capture_output=True, text=True, timeout=1800)',
    '        if _run.returncode != 0 or not _wm_os.path.getsize(_tmp):',
    '            raise RuntimeError("ffmpeg failed: " + (_run.stderr or "")[-500:])',
    '        _wm_os.replace(_tmp, _wm_path)',
    '        _wm_entry["status"] = "watermarked"',
    '    except Exception as _wm_err:',
    '        _wm_entry["status"] = "failed"',
    '        _wm_entry["error"] = str(_wm_err)[-500:]',
    '        try:',
    '            _wm_os.remove(_wm_path + ".grolo-watermarking.mp4")',
    '        except OSError:',
    '            pass',
    '    _wm_report["files"].append(_wm_entry)',
    '    print("Grolo watermark:", _wm_entry["file"], _wm_entry["status"])',
    'with open(_wm_os.path.join(_wm_root, "grolo-watermark-report.json"), "w") as _f:',
    '    _wm_json.dump(_wm_report, _f, indent=2)',
    '_wm_failed = [_e for _e in _wm_report["files"] if _e["status"] == "failed"]',
    'if not _wm_videos:',
    '    raise RuntimeError("Grolo watermark: no MP4 output found under /kaggle/working")',
    'if _wm_failed:',
    '    raise RuntimeError("Grolo watermark failed for "',
    '                       + ", ".join(_e["file"] for _e in _wm_failed)',
    '                       + " — refusing to deliver unwatermarked video")',
    'print("Grolo watermark applied to", len(_wm_videos), "video(s)")',
    '',
  ].join('\n');
}
