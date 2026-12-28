# `elib` SSO Pilot Production (Phase 4) — Hướng dẫn ghép `Reverse_proxy` & env OIDC

> Tài liệu tham chiếu cho **Muse** và **Hiếu** khi triển khai pilot 1 người (`hieuvm`) trên `tecco1`.
> Code trong repo `Reverse_proxy` nhánh `dev` **không** chứa các block production `cde` / `esign` / `auth` (chúng nằm trong patch production trên `tecco1`).

---

## 1. Đoạn `Caddyfile` drop-in cho block `elib.smart-rail.vn` trên `tecco1`

Ghép nguyên khối `@elib_auth` + `handle @elib_auth` bên dưới vào **trong block `elib.smart-rail.vn`**, đặt **trước** `handle` mặc định. **Không** chỉnh sửa các block `cde`, `esign`, `auth` hay rule chặn `/admin/*`, `/realms/master/*`.

```caddyfile
	# OIDC SSO routes cho elib-service (Phase 4): chỉ mở đúng 4 endpoint OIDC,
	# chuyển thẳng sang elib-service:3200 (1 hop, khớp TRUSTED_PROXIES=caddy / TRUST_PROXY=true).
	# [CẦN XÁC MINH] Kiểm tra tên service/port upstream thật của elib-service trên tecco1.
	@elib_auth path /auth/login /auth/callback /auth/logout /auth/backchannel-logout
	handle @elib_auth {
		reverse_proxy elib-service:3200 {
			header_up Host {http.request.hostport}
			header_up X-Forwarded-For {remote_host}
			header_up X-Forwarded-Proto {scheme}
			header_up X-Real-IP {remote_host}
			transport http {
				dial_timeout 10s
				response_header_timeout 30s
			}
		}
	}
```

### Lưu ý mạng nội bộ & tránh hairpin NAT (`auth.smart-rail.vn` listener `443`)

1. **Caddy → `elib-service`:** Container `reverse-proxy-caddy` phải tham gia mạng Docker `elib-net` (đã thêm vào `docker-compose.override.yml` trong nhánh `dev`) để phân giải được `elib-service:3200`. `[CẦN XÁC MINH]` xác nhận trạng thái gắn mạng `elib-net` trên `tecco1`.
2. **`elib-service` → `auth.smart-rail.vn` (discovery / token / JWKS) & Keycloak → `elib.smart-rail.vn` (backchannel logout):**
   - Để tránh đi vòng hairpin NAT ra IP công cộng, gắn network alias `auth.smart-rail.vn` trên container Caddy (trong mạng nội bộ dùng chung) hoặc khai `extra_hosts` trỏ `auth.smart-rail.vn` (và `elib.smart-rail.vn` nếu cần cho backchannel) về listener `443` trong Caddy container.
   - Giữ nguyên `OIDC_ISSUER=https://auth.smart-rail.vn/realms/smartrail` để xác thực claim `iss` chuẩn. Nếu có URL nội bộ tách riêng (split-horizon), đặt qua `OIDC_INTERNAL_URL`.
3. **Tin cậy IP thật (`TRUST_PROXY`):**
   - Route `@elib_auth` đi thẳng `Caddy → elib-service:3200` là **1 hop** (`TRUST_PROXY=true` trên `elib-service`, khớp `TRUSTED_PROXIES=caddy` trên Caddy). `[CẦN XÁC MINH]` nếu trên `tecco1` còn thêm lớp proxy trung gian trước Caddy thì phải chỉnh số hop tương ứng.
4. **Dự phòng qua Fastify (`src/elib-proxy.ts`):**
   - Nhánh `dev` cũng bổ sung allowlist `/auth/{login,callback,logout,backchannel-logout}` trong `src/elib-proxy.ts` cho môi trường chạy trực tiếp không qua Caddy (hoặc khi test cục bộ).

---

## 2. Danh sách biến môi trường OIDC cho `elib-service` production

Đối chiếu trực tiếp từ `elib-service/.env.example:201-227` và `elib-service/src/config.ts:183-207`. **Không commit secret thật vào Git.**

| Biến môi trường | Giá trị production đề xuất | Ghi chú |
| :--- | :--- | :--- |
| `OIDC_ENABLED` | `true` | Đặt `false` để rollback tắt SSO ngay mà không đổi image |
| `OIDC_ISSUER` | `https://auth.smart-rail.vn/realms/smartrail` | Public issuer dùng xác thực claim `iss` và redirect trình duyệt |
| `OIDC_INTERNAL_URL` | *(để trống hoặc URL nội bộ)* | Tùy chọn split-horizon cho discovery/token/JWKS server-to-server; để trống nếu dùng alias nội bộ `auth.smart-rail.vn:443` |
| `OIDC_CLIENT_ID` | `elib` | `[CẦN XÁC MINH]` khớp đúng Client ID trên realm `smartrail` của `auth.smart-rail.vn` |
| `OIDC_CLIENT_SECRET` | `<SECRET_TREN_SERVER>` | Secret confidential lấy từ Keycloak admin console, chỉ đặt trong `.env` server |
| `OIDC_REDIRECT_URI` | `https://elib.smart-rail.vn/auth/callback` | Phải khớp chính xác Valid Redirect URIs trên Keycloak |
| `OIDC_POST_LOGOUT_REDIRECT_URI` | `https://elib.smart-rail.vn/` | Phải khớp Post Logout Redirect URIs trên Keycloak |
| `OIDC_TOKEN_ENC_KEY` | `<RANDOM_32_BYTE_SECRET>` | Khóa mã hóa AES-256-GCM cho token lưu DB phía server (để trống thì suy từ `SESSION_SECRET`) |
| `OIDC_REFRESH_CHECK_SECONDS` | `300` | Chu kỳ refresh-check phát hiện disable/signout từ Keycloak (5 phút) |
| `OIDC_OFFLINE_GRACE_SECONDS` | `14400` | Cửa sổ đọc tiếp tối đa khi IAM sập (4 giờ); thao tác admin vẫn fail-closed |
| `OIDC_HTTP_TIMEOUT_MS` | `5000` | Timeout mỗi request HTTP sang IAM |
| `OIDC_LOCAL_BREAK_GLASS_EMAILS` | *(để trống)* | Mặc định chặn toàn bộ local password login với user đã gắn `user_identities` |
| `COOKIE_SECURE` | `true` | Bắt buộc khi chạy sau HTTPS |
| `TRUST_PROXY` | `true` | 1 hop proxy (`Caddy → elib-service:3200`) để audit log ghi IP thật |

**Cấu hình tương ứng phía Keycloak client `elib` (`[CẦN XÁC MINH]`):**
- Valid Redirect URIs: `https://elib.smart-rail.vn/auth/callback`
- Valid Post Logout Redirect URIs: `https://elib.smart-rail.vn/`
- Backchannel Logout URL: `https://elib.smart-rail.vn/auth/backchannel-logout`

---

## 3. Ghi chú UI & Luồng đăng nhập

- Màn hình đăng nhập Smart.Rail (`#elib-login-box`) bổ sung nút **"Đăng nhập SSO nhân viên"** (`href="/auth/login"`, cùng origin).
- **Nhân viên đã liên kết IAM (`user_identities`):** bắt buộc đăng nhập qua SSO; nếu thử mật khẩu cục bộ, `elib-service` trả `403 SSO_REQUIRED` và UI hiển thị hướng dẫn dùng nút SSO.
- **Khách ngoài (`external` chưa gắn IAM):** giữ nguyên form đăng nhập cục bộ (`POST /api/elib/auth/login`) và nút đăng ký.
- **Đăng xuất:** phiên `authMethod === 'oidc'` chuyển hướng trình duyệt tới `/auth/logout` (RP-initiated logout sang Keycloak); phiên `local` giữ nguyên `POST /api/elib/auth/logout`.

---

## 4. Tóm tắt Phần B — Pilot & Rollback (Hiếu & Muse thực hiện trên `tecco1`)

1. Hiếu merge `elib-service` branch `dev` (`24750a5`) vào `main` để CI build image GHCR; duyệt nhánh `dev` của `Reverse_proxy`.
2. Muse cấu hình `.env` OIDC production trên server, deploy image `elib-service` mới và ghép snippet `@elib_auth` + UI mới vào `Reverse_proxy`.
3. Liên kết **thủ công** `(iss, sub)` của `hieuvm` với tài khoản admin `elib` trong bảng `user_identities` (**không** ghép tự động theo email).
4. Pilot 1 người (`hieuvm`): đăng nhập SSO (`elib-admin` / `internal`), thử mật khẩu local (`403 SSO_REQUIRED`), thử user `external` login local, thử backchannel logout/disable và đối chiếu audit `login`, `logout`, `login_failed`, `download` có IP thật.
5. **Rollback nhanh:** đặt `OIDC_ENABLED=false` (tắt SSO ngay) hoặc revert image `elib-service` về `e3262d1` và gỡ block `@elib_auth` khỏi `Caddyfile`.
