# NixOS tools for producing the demo video.
#
#   nix-shell scripts/demo-video/lib/shell.nix
#
# ffmpeg does the assembly, masking, probing and muxing. Chromium renders the
# two cards. tesseract backs the PII check. piper-tts is the good voice and
# pulls a large closure (~1.8 GiB); espeak-ng is the rough fallback.
# xdotool/maim/xvfb/openbox drive the screenshot capture; wtype and wf-recorder
# drive and record your own VS Code under Sway (record-vscode.sh).
{ pkgs ? import <nixpkgs> { } }:
pkgs.mkShell {
  packages = with pkgs; [
    # ffmpeg-full, not ffmpeg: nixpkgs' default ffmpeg is built with
    # --disable-libxcb, so it has no x11grab device and record-vscode.sh's X11
    # backend cannot record. ffmpeg-full enables libxcb (and shape/shm/xfixes
    # for -draw_mouse).
    ffmpeg-full
    chromium
    tesseract
    espeak-ng
    piper-tts
    xdotool
    wtype
    wf-recorder
    maim
    xvfb
    openbox
    dejavu_fonts
  ];

  shellHook = ''
    echo "demo video tools:"
    echo "  ffmpeg   $(ffmpeg -version 2>/dev/null | head -n1 | cut -d' ' -f3)"
    echo "  chromium $(chromium --version 2>/dev/null)"
  '';
}
