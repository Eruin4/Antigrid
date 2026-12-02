# 메인 PC에서 사용하기

## miniPC DNS 설정 (2026-11-13)

`192.168.0.5`에 Tailscale 설치 후 VPN DNS가 우선 적용됐으나, 지정된 DNS 서버로 보내는 요청이 tailnet 접근 규칙에 거부되어 릴레이에서 `getaddrinfo EAI_AGAIN`이 발생했다. `.5`에서 `sudo tailscale set --accept-dns=false`를 적용해 기존 LAN DNS `192.168.0.3`, `192.168.0.5`를 사용하도록 복구했다. 이 설정은 재시작 후에도 유지되며 VPN 연결은 유지한다. `.5`에서 Tailscale의 MagicDNS 자동 이름 조회는 사용하지 않는다. Windows PC는 Tailscale 없이 `.5:18082`로 직접 연결한다.

VPN DNS를 다시 사용하려면 먼저 tailnet의 DNS 서버 접근 규칙을 수정하고 UDP/TCP 53 응답을 검증한 뒤 `.5`에서 `sudo tailscale set --accept-dns=true`를 실행한다. 변경 전 DNS 상태는 운영 서버에 기록했다.

## 설치

1. 이 프로젝트의 `extension/`에는 설치 가능한 Chrome 확장이 들어 있다. 개발과 재빌드는 `192.168.0.3:/home/eruin/project/minipc/antigrid`에서 한다. 빌드할 때는 해당 프로젝트에서 `npm ci` 후 `npm run build:extension`을 실행한다.
2. Linux 방화벽에서 메인 PC의 접속을 허용한다: `sudo ufw allow from 192.168.0.2 to 192.168.0.5 port 18082 proto tcp`. PowerShell에서 `powershell -ExecutionPolicy Bypass -File .\deploy\start-main-pc.ps1`을 실행한다. Linux의 `/home/eruin/project/antigrid`에 배포 파일이 있어야 한다.
3. Chrome에서 `chrome://extensions`를 열고 **개발자 모드 → 압축해제된 확장 프로그램을 로드합니다**를 선택한 다음 이 프로젝트의 `extension` 폴더를 고른다.
4. Antigrid 아이콘을 눌러 설정을 열고 **설정 파일 불러오기**에서 이 프로젝트의 `.runtime/control.json`을 선택한다. **연결 확인**이 성공해야 한다.
5. 이미 열려 있는 CHZZK 탭을 새로고침한다. 시청 권한이 있는 라이브 영상은 자동으로 시작한다. 기본 화질은 1080p이며 해당 화질이 없으면 자동 화질을 사용한다. 소리가 나지 않으면 볼륨 바 옆 스피커를 눌러 소리를 켠다. 영상 아래에서 볼륨과 방송이 제공하는 화질을 조절하고 전체화면으로 전환할 수 있다. 전체화면 하단바는 마우스 움직임이 없으면 숨고 움직이면 다시 나타난다. 기존 설치를 업데이트할 때는 `chrome://extensions`의 Antigrid 새로고침 버튼을 누른 뒤 방송 페이지도 새로고침한다. 현재 버전은 **0.3.10**이다.

현재 PC의 확장 폴더:

`C:\Users\ppggh\.visualstudio\server\5_antigrid\antigrid\extension`

설정 파일:

`C:\Users\ppggh\.visualstudio\server\5_antigrid\antigrid\.runtime\control.json`

HTTPS 인증서: `.runtime/tls/server.crt`. SAN에는 `192.168.0.5`와 이전 주소 `192.168.0.3`이 포함된다. 현재 메인 PC 사용자 인증서 저장소에 등록된 지문은 `57D2253FA025D3810FD9AF0AAE5DFEF3A420F862`이다. 다른 Windows 사용자나 PC에서 설치할 때는 인증서의 SHA-256 지문 `E4:D3:B1:0B:50:C9:56:FE:0B:B3:42:DA:70:85:B6:42:73:E1:47:62:71:5A:42:AC:F8:4D:39:8D:D5:6D:F1:91`을 확인하고 `Import-Certificate -FilePath .\.runtime\tls\server.crt -CertStoreLocation Cert:\CurrentUser\Root`로 신뢰 등록한다. 비밀키는 `.5` Linux 서버에만 둔다. 인증서 만료일은 2027-11-08이다. 

영상에는 재생바와 시작·종료 버튼이 없다. LL-HLS를 우선 사용해 최신 라이브 조각을 짧은 버퍼로 이어 재생한다. 일시정지나 탭 닫기, 페이지 이동은 미디어 요청과 릴레이 세션을 정리한다. 오류로 재생이 중단되면 영상을 클릭해 새 세션으로 연결할 수 있다. 버퍼 정지가 발생해도 라이브 지연 목표를 늘리지 않는다. 서버는 CDN 연결을 재사용하고 재생목록 대기 요청과 영상 조각 요청에 별도 연결 풀을 사용한다. 1초 이상 걸린 영상 요청은 서버 로그의 slow_media에 응답 헤더·첫 데이터·전체 소요 시간을 기록한다. 네트워크 오류나 12초 이상 버퍼 정지가 지속되면 재생 주소를 최대 다섯 번 자동 갱신한다.

작업을 마치면 탭을 닫는다. 모든 LAN 재생 세션을 종료하려면 `powershell -ExecutionPolicy Bypass -File .\deploy\stop-main-pc.ps1`을 실행한다. 서버 릴레이는 LAN 주소에서 대기하며 세션이 없으면 미디어를 받지 않는다. Windows 재부팅 후에는 시작 스크립트로 접속 상태를 확인할 수 있다. `.5`의 시스템 systemd 서비스 `antigrid-relay.service`가 서버 부팅 시 릴레이를 자동 시작하고 오류 종료 시 3초 후 다시 실행한다. 치지직 라이브 탭을 열면 확장이 재생을 시작하고 탭을 닫으면 영상 전송을 멈춘다.

`.5` 서버에서 자동 시작 상태는 `systemctl status antigrid-relay.service`, 로그는 `journalctl -u antigrid-relay.service`로 확인한다. 다시 설치하려면 프로젝트의 `deploy/antigrid-relay.service`와 `deploy/install-auto-start.mjs`를 `.5` 서버에 복사한 뒤 `sudo /usr/bin/node deploy/install-auto-start.mjs`를 실행한다. 설치 스크립트는 `.5` 주소가 있는 서버에서만 실행된다. 이 PC의 시작 스크립트는 `.runtime/relay_ed25519`와 `.runtime/relay_known_hosts`가 있으면 해당 SSH 키와 검증된 호스트 키를 사용한다.

## 연결 구성

```text
CHZZK 페이지: 로그인 / 채팅 / 탐색
  └─ 확장 소유 플레이어 (HLS.js, Media Source Extensions)
       └─ LAN HTTPS → 192.168.0.5:18082
            └─ CHZZK CDN (요청할 때만 전송)
```

릴레이는 `192.168.0.5`에 바인딩하고 `192.168.0.2` 메인 PC, 이전 `.3` 전달 경로, 서버 자체 `.5`의 접속만 허용한다. 새 확장은 `.5`에 직접 연결해 `.3`을 거치지 않는다. `.3`의 기존 nginx TCP 전달은 아직 새로고침하지 않은 확장을 위해 유지하며 이전 사용자 릴레이 서비스는 비활성 상태를 유지한다. `.3`에서 예전 릴레이를 다시 시작하지 않는다. 시작 스크립트는 SSH를 서버 관리와 설정 파일 복사에만 사용하며 영상 데이터는 SSH 터널을 통과하지 않는다. 확장 자체의 출처와 지정된 호스트 권한으로 요청하므로 CHZZK 페이지에 릴레이 주소를 직접 넣거나 CORS를 전체 허용할 필요가 없다. 토큰은 확장 신뢰 컨텍스트 전용 저장소에 보관하며 페이지와 content script에 전달하지 않는다. CHZZK 쿠키도 릴레이로 전달하지 않는다. LAN 영상과 제어 요청은 HTTPS로 암호화된다.

확장이 `document_start`에 원본 플레이어의 재생 정보 응답을 제거하고 원본 media play와 WebRTC 연결을 차단한다. DNR 규칙은 CHZZK 페이지가 요청하는 HLS 미디어, 로컬 커넥터, P2P 설정 요청을 차단한다. 확장 플레이어는 별도 출처이므로 이 규칙의 적용 대상이 아니다. 화면 배치에는 2026-09-26에 확인한 CHZZK 플레이어 컴포넌트 선택자를 사용한다. 사이트 변경으로 플레이어가 표시되지 않으면 확장을 끈 뒤 페이지를 새로고침하여 원래 재생으로 돌아갈 수 있다.

## 범위와 남은 확인

- 공개 라이브와 치지직에서 현재 계정에 재생을 허용한 로그인·연령 제한 라이브를 지원한다. 치지직의 로그인 또는 본인 인증 안내가 나타나면 공식 절차를 완료한 뒤 방송 페이지를 새로고침한다. 릴레이에는 치지직이 발급한 재생 주소만 전달한다.
- 기본 재생은 LL-HLS를 우선 선택하고 방송이 제공하지 않으면 표준 HLS로 돌아간다. 2026-09-27 실제 LAN 릴레이에서 LL-HLS 1080p 영상·음성을 30초 재생했으며 재생 지점은 라이브 끝에서 약 2.3초 뒤에 유지됐다. 뒤처진 경우 HLS.js의 안전한 라이브 지점으로 이동한다.
- 테스트는 별도 프로필의 Windows Chromium에서 수행했다. 일상용 Chrome 프로필에 자동 설치하지 않았다. 실제 사용자 Chrome의 로그인 상태 유지와 NLiveConnector의 프로세스별 전송량은 설치 후 추가 확인 대상이다.
- 확장 비활성화나 브라우저 강제 종료처럼 삭제 요청을 보낼 수 없는 상황은 서버의 30초 유휴 만료가 남은 세션을 정리한다. 미디어는 요청이 끊기면 즉시 가져오지 않는다.
- 기존 NLiveConnector 프로세스를 강제로 종료하지 않는다. 다른 CHZZK 탭이 원본 플레이어를 사용하는 경우 해당 탭의 전송은 별도로 남을 수 있다.
