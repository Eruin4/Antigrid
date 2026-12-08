# miniPC Antigrid 실행

sudo systemctl status antigrid-relay.service
sudo systemctl restart antigrid-relay.service
sudo journalctl -u antigrid-relay.service

수신은 192.168.0.5:18082이며, 기존 인증서와 토큰을 유지한다.
기존 클라이언트 주소 https://192.168.0.3:18082는 본 서버 TCP 전달기를 통해 유지한다.
인증서는 기존 IP .3용이므로 브라우저에 .5 주소를 직접 입력하지 않는다.
공개 플레이리스트 URL도 .3을 유지한다. HLS 요청·가공·업스트림 통신은 miniPC에서 수행한다.
본 서버 전달기 전환을 완료했고 기존 주소를 통한 실제 HLS 중계를 검증했다.
