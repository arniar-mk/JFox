// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Which of this computer's addresses the phone listener binds: one private IPv4 address of
// the home network, never 0.0.0.0. Virtual interfaces (VPNs, virtual machines, containers)
// carry private addresses too, and a phone cannot reach them.
//
// This module does not import 'electron'.
import { isIPv4 } from 'node:net';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

/** Interface names no phone is behind: tunnels, bridges, virtual machines, containers, AirDrop. */
const VIRTUAL = /^(utun|tun|tap|ppp|ipsec|bridge|vmnet|vmenet|vnic|awdl|llw|anpi|ap\d|docker|br-|veth|vboxnet|virbr|zt|tailscale|wg)|vethernet|virtual|vmware|hyper-v|wsl|loopback|tailscale|zerotier|wireguard|openvpn/i;

/** 10/8, 172.16/12 or 192.168/16. */
export function isHomeAddress(address: string): boolean {
  if (!isIPv4(address)) return false;
  const [a = 0, b = 0] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Whether a connection's other end is on the home network, or this computer itself. */
export function isHomePeer(address: string | undefined): boolean {
  if (!address) return false;
  const plain = address.replace(/^::ffff:/i, '');
  return isHomeAddress(plain) || (isIPv4(plain) && plain.startsWith('127.'));
}

/** The home network addresses of this computer, the likeliest first: 192.168, then 10, then 172.16. */
export function homeAddresses(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()): string[] {
  const rank = (address: string) => (address.startsWith('192.168.') ? 0 : address.startsWith('10.') ? 1 : 2);
  return Object.entries(interfaces)
    .filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([name, infos]) => (infos ?? []).map((info) => ({ name, info })))
    .filter(({ info }) => info.family === 'IPv4' && !info.internal && isHomeAddress(info.address))
    .sort((x, y) => rank(x.info.address) - rank(y.info.address) || x.name.localeCompare(y.name, 'en', { numeric: true }))
    .map(({ info }) => info.address);
}
