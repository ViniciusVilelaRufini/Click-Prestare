import 'package:click/services/interfone/sdp_central.dart';
import 'package:flutter_test/flutter_test.dart';

// Bancada 01/12: a oferta do iPhone traz o H264 High (640c34) antes do Constrained Baseline (42e034); a
// central ficava com o High e o vídeo do facial (Baseline) saía preto só no iPhone.
const _ofertaIphone = 'v=0\r\n'
    'o=- 1 2 IN IP4 127.0.0.1\r\n'
    's=-\r\n'
    't=0 0\r\n'
    'm=audio 9 UDP/TLS/RTP/SAVPF 0 8 126\r\n'
    'a=rtpmap:0 PCMU/8000\r\n'
    'a=rtpmap:8 PCMA/8000\r\n'
    'a=rtpmap:126 telephone-event/8000\r\n'
    'a=sendrecv\r\n'
    'm=video 9 UDP/TLS/RTP/SAVPF 96 97 98 99\r\n'
    'a=rtpmap:96 H264/90000\r\n'
    'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640c34\r\n'
    'a=rtpmap:97 rtx/90000\r\n'
    'a=fmtp:97 apt=96\r\n'
    'a=rtpmap:98 H264/90000\r\n'
    'a=fmtp:98 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e034\r\n'
    'a=rtpmap:99 rtx/90000\r\n'
    'a=fmtp:99 apt=98\r\n'
    'a=recvonly\r\n';

void main() {
  test('iPhone: o Constrained Baseline (42e034) vai primeiro no m=video, antes do High (640c34)', () {
    final s = filtrarSdpParaCentral(_ofertaIphone);
    final mVideo = s.split('\r\n').firstWhere((l) => l.startsWith('m=video'));
    expect(mVideo.split(' ').sublist(3), ['98', '99', '96', '97']);
  });
}
