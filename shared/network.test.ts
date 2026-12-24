// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  cidrFamily,
  compareAddresses,
  duplicateNotice,
  findItemDuplicates,
  formatMac,
  ipFamily,
  ipToNumber,
  isCidr,
  isInRange,
  isInSubnet,
  isIpAddress,
  isMacAddress,
  macHexDigits,
  macQueryDigits,
  numberToIp,
  parseSubnet,
  rangeSize,
  serialKey,
  usableAddresses,
} from './network.ts';

describe('MAC addresses', () => {
  it('keeps the hex digits whatever the separators', () => {
    expect(macHexDigits('AA:BB:CC:DD:EE:FF')).toBe('aabbccddeeff');
    expect(macHexDigits('aa-bb-cc-dd-ee-ff')).toBe('aabbccddeeff');
    expect(macHexDigits('aabb.ccdd.eeff')).toBe('aabbccddeeff');
    expect(macHexDigits('')).toBe('');
  });

  it('accepts six octets in the common forms and nothing else', () => {
    expect(isMacAddress('AA:BB:CC:DD:EE:FF')).toBe(true);
    expect(isMacAddress(' aa-bb-cc-dd-ee-ff ')).toBe(true);
    expect(isMacAddress('aabb.ccdd.eeff')).toBe(true);
    expect(isMacAddress('aabbccddeeff')).toBe(true);
    expect(isMacAddress('aa:bb:cc:dd:ee')).toBe(false);
    expect(isMacAddress('aa:bb:cc:dd:ee:ff:00')).toBe(false);
    expect(isMacAddress('aa:bb:cc:dd:ee:gg')).toBe(false);
    expect(isMacAddress('AA:BB:CC:DD:EE:FF (Randomized)')).toBe(false);
    expect(isMacAddress('')).toBe(false);
  });

  it('reads a search query as MAC digits only when it is shaped like a MAC', () => {
    expect(macQueryDigits('AABBCCDDEEFF')).toBe('aabbccddeeff');
    expect(macQueryDigits(' aa-bb-cc-dd-ee-ff ')).toBe('aabbccddeeff');
    expect(macQueryDigits('aabb.ccdd.eeff')).toBe('aabbccddeeff');
    // A fragment from either end of a sticker, with a partial group.
    expect(macQueryDigits('dd:ee:ff')).toBe('ddeeff');
    expect(macQueryDigits('e:ff:00:1')).toBe('eff001');
    expect(macQueryDigits('ccdd.ee')).toBe('ccddee');
    // Too short to tell from an ordinary word or number.
    expect(macQueryDigits('cafe')).toBeNull();
    expect(macQueryDigits('aa:bb')).toBeNull();
    // Addresses and other text are not MACs.
    expect(macQueryDigits('10.0.0.2')).toBeNull();
    expect(macQueryDigits('192.168.100.200')).toBeNull();
    expect(macQueryDigits('10.10.10.10')).toBeNull();
    expect(macQueryDigits('2001:db8::1')).toBeNull();
    expect(macQueryDigits('core switch')).toBeNull();
    expect(macQueryDigits('aa:bb:cc:dd:ee:ff:00')).toBeNull();
  });

  it('formats a MAC as lower-case colon pairs, or refuses it', () => {
    expect(formatMac('AA-BB-CC-DD-EE-FF')).toBe('aa:bb:cc:dd:ee:ff');
    expect(formatMac('0011.2233.4455')).toBe('00:11:22:33:44:55');
    expect(formatMac('not a mac')).toBeNull();
  });
});

describe('IP addresses', () => {
  it('accepts IPv4 dotted quads within range', () => {
    expect(isIpAddress('192.168.1.5')).toBe(true);
    expect(isIpAddress(' 10.0.0.1 ')).toBe(true);
    expect(isIpAddress('0.0.0.0')).toBe(true);
    expect(isIpAddress('255.255.255.255')).toBe(true);
    expect(isIpAddress('192.168.1')).toBe(false);
    expect(isIpAddress('192.168.1.256')).toBe(false);
    expect(isIpAddress('192.168.1.5/24')).toBe(false);
    expect(isIpAddress('192.168.1.a')).toBe(false);
    expect(isIpAddress('')).toBe(false);
  });

  it('accepts IPv6 in full, compressed, and with an IPv4 tail', () => {
    expect(isIpAddress('2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toBe(true);
    expect(isIpAddress('2001:db8::1')).toBe(true);
    expect(isIpAddress('::1')).toBe(true);
    expect(isIpAddress('::')).toBe(true);
    expect(isIpAddress('fe80::1ff:fe23:4567:890a')).toBe(true);
    expect(isIpAddress('::ffff:192.168.1.5')).toBe(true);
    expect(isIpAddress('2001:db8::1::2')).toBe(false);
    expect(isIpAddress('2001:db8:1:2:3:4:5:6:7')).toBe(false);
    expect(isIpAddress('2001:db8::12345')).toBe(false);
    expect(isIpAddress('fe80::1%eth0')).toBe(false);
    expect(isIpAddress('::ffff:192.168.1.999')).toBe(false);
    expect(isIpAddress('1:2:3:4:5:6:7')).toBe(false);
  });
});

describe('subnets in CIDR form', () => {
  it('takes an address with a prefix its family allows', () => {
    expect(isCidr('10.0.10.0/24')).toBe(true);
    expect(isCidr(' 192.168.1.0/24 ')).toBe(true);
    // The host bits are not checked: a gateway written with its prefix names the same subnet.
    expect(isCidr('10.0.10.1/24')).toBe(true);
    expect(isCidr('0.0.0.0/0')).toBe(true);
    expect(isCidr('10.0.0.1/32')).toBe(true);
    expect(isCidr('2001:db8:1::/64')).toBe(true);
    expect(isCidr('::/0')).toBe(true);
    expect(isCidr('fe80::1/128')).toBe(true);
  });

  it('refuses a bad prefix, a missing one, and anything that is not an address', () => {
    expect(isCidr('10.0.10.0/33')).toBe(false);
    expect(isCidr('2001:db8::/129')).toBe(false);
    // An IPv6 prefix on an IPv4 address is out of range for its family.
    expect(isCidr('10.0.10.0/64')).toBe(false);
    expect(isCidr('10.0.10.0/024')).toBe(false);
    expect(isCidr('10.0.10.0/-1')).toBe(false);
    expect(isCidr('10.0.10.0/')).toBe(false);
    expect(isCidr('10.0.10.0//24')).toBe(false);
    expect(isCidr('10.0.10.0/24/24')).toBe(false);
    expect(isCidr('10.0.10.0')).toBe(false);
    expect(isCidr('10.0.10.256/24')).toBe(false);
    expect(isCidr('not a network/24')).toBe(false);
    expect(isCidr('')).toBe(false);
  });
});

describe('addresses as numbers, in both families', () => {
  it('names the family of an address and of a subnet, and nothing else', () => {
    expect(ipFamily('10.0.10.5')).toBe('ipv4');
    expect(ipFamily(' 2001:db8::1 ')).toBe('ipv6');
    expect(ipFamily('::ffff:192.168.1.1')).toBe('ipv6');
    expect(ipFamily('10.0.10.256')).toBeNull();
    expect(ipFamily('')).toBeNull();
    expect(cidrFamily('10.0.10.0/24')).toBe('ipv4');
    expect(cidrFamily('2001:db8::/64')).toBe('ipv6');
    // A bare address is not a subnet, whichever family it is in.
    expect(cidrFamily('10.0.10.0')).toBeNull();
    expect(cidrFamily('2001:db8::1')).toBeNull();
  });

  it('turns an address into its number and back, IPv4 tails included', () => {
    expect(ipToNumber('0.0.0.0')).toBe(0n);
    expect(ipToNumber('10.0.10.5')).toBe(167_774_725n);
    expect(ipToNumber('255.255.255.255')).toBe(4_294_967_295n);
    expect(ipToNumber('::1')).toBe(1n);
    expect(ipToNumber('2001:db8::1')).toBe(ipToNumber('2001:0db8:0000:0000:0000:0000:0000:0001'));
    // An IPv4 tail is the low 32 bits of the IPv6 address.
    expect(ipToNumber('::ffff:10.0.10.5')).toBe(0xff_ff_00_00_00_00n + 167_774_725n);
    expect(ipToNumber('not an address')).toBeNull();
    expect(numberToIp(167_774_725n, 'ipv4')).toBe('10.0.10.5');
    expect(numberToIp(1n, 'ipv6')).toBe('0:0:0:0:0:0:0:1');
  });

  it('parses a subnet into the block it covers, host bits cleared', () => {
    const lan = parseSubnet('10.0.10.37/24');
    expect(lan).toEqual({
      family: 'ipv4',
      prefix: 24,
      network: ipToNumber('10.0.10.0'),
      last: ipToNumber('10.0.10.255'),
      size: 256n,
    });
    expect(parseSubnet('2001:db8:1::/64')?.size).toBe(1n << 64n);
    expect(parseSubnet('10.0.10.0')).toBeNull();
    expect(parseSubnet('')).toBeNull();
  });

  it('says which addresses a subnet holds, and how many a device may take', () => {
    const lan = parseSubnet('10.0.10.0/24');
    expect(lan).not.toBeNull();
    if (lan === null) {
      return;
    }
    expect(isInSubnet('10.0.10.1', lan)).toBe(true);
    expect(isInSubnet('10.0.10.255', lan)).toBe(true);
    expect(isInSubnet('10.0.11.1', lan)).toBe(false);
    // A different family is never inside, however the numbers compare.
    expect(isInSubnet('2001:db8::1', lan)).toBe(false);
    expect(isInSubnet('nonsense', lan)).toBe(false);
    // A /24 keeps its network and broadcast addresses back; a /31 does not.
    expect(usableAddresses(lan)).toBe(254n);
    expect(usableAddresses(parseSubnet('10.0.10.0/31') ?? lan)).toBe(2n);
    expect(usableAddresses(parseSubnet('2001:db8::/126') ?? lan)).toBe(4n);
    // IPv6 keeps nothing back however wide the block: a /29 is every one of its addresses.
    expect(usableAddresses(parseSubnet('2001:db8::/29') ?? lan)).toBe(2n ** 99n);
  });

  it('sorts addresses by family and value, leaving unreadable text last', () => {
    const sorted = ['2001:db8::5', 'not an address', '10.0.10.9', '10.0.10.10'].toSorted(
      compareAddresses,
    );
    expect(sorted).toEqual(['10.0.10.9', '10.0.10.10', '2001:db8::5', 'not an address']);
    expect(compareAddresses('10.0.10.1', '10.0.10.1')).toBe(0);
  });

  it('counts a DHCP range and says what falls in it', () => {
    expect(isInRange('10.0.10.150', '10.0.10.100', '10.0.10.200')).toBe(true);
    expect(isInRange('10.0.10.100', '10.0.10.100', '10.0.10.200')).toBe(true);
    expect(isInRange('10.0.10.99', '10.0.10.100', '10.0.10.200')).toBe(false);
    // A half-written or mixed-family range holds nothing rather than everything.
    expect(isInRange('10.0.10.150', '10.0.10.100', '')).toBe(false);
    expect(isInRange('10.0.10.150', '10.0.10.100', '2001:db8::1')).toBe(false);
    expect(rangeSize('10.0.10.100', '10.0.10.200')).toBe(101n);
    expect(rangeSize('10.0.10.200', '10.0.10.100')).toBe(0n);
    expect(rangeSize('', '')).toBe(0n);
  });
});

describe('live item duplicate check', () => {
  const siblings = [
    {
      id: 'item-core',
      name: 'Core switch',
      ipAddress: '10.0.10.1',
      macAddress: 'aa:bb:cc:dd:ee:01',
      extraMacs: [{ mac: 'aa:bb:cc:dd:ee:99' }],
      serial: 'SN-CORE-01',
    },
    {
      id: 'item-edge',
      name: 'Edge router',
      ipAddress: '2001:0db8:0000:0000:0000:0000:0000:0001',
      macAddress: '11-22-33-44-55-66',
      extraMacs: [],
      serial: 'sn-core-01',
    },
    {
      id: 'item-dup-name',
      name: 'Core switch',
      ipAddress: '10.0.10.1',
      macAddress: '',
      extraMacs: [],
      serial: '',
    },
  ];

  it('normalizes serial keys by trimming and folding case', () => {
    expect(serialKey('  SN-AbC-9  ')).toBe('sn-abc-9');
    expect(serialKey(' ')).toBe('');
  });

  it('matches IPv4, canonical IPv6, primary/extra MACs across separators, and serials while excluding self', () => {
    expect(
      findItemDuplicates(
        { ipAddress: '10.0.10.1', macAddress: 'AABB.CCDD.EE99', serial: ' sn-core-01 ' },
        siblings,
      ),
    ).toEqual({
      ipAddress: ['Core switch'],
      macAddress: ['Core switch'],
      serial: ['Core switch', 'Edge router'],
    });

    // Compressed IPv6 matches expanded IPv6; IPv4-mapped IPv6 stays distinct from IPv4.
    expect(
      findItemDuplicates({ ipAddress: '2001:db8::1', macAddress: '', serial: '' }, siblings)
        .ipAddress,
    ).toEqual(['Edge router']);
    expect(
      findItemDuplicates({ ipAddress: '::ffff:10.0.10.1', macAddress: '', serial: '' }, siblings)
        .ipAddress,
    ).toEqual([]);

    // Partial or blank values never trigger false positives while typing.
    expect(
      findItemDuplicates({ ipAddress: '10.0.10', macAddress: 'aa:bb:cc', serial: ' ' }, siblings),
    ).toEqual({ ipAddress: [], macAddress: [], serial: [] });

    // Editing an item never warns against itself.
    expect(
      findItemDuplicates(
        { ipAddress: '2001:db8::1', macAddress: '11:22:33:44:55:66', serial: 'SN-CORE-01' },
        siblings,
        'item-edge',
      ),
    ).toEqual({ ipAddress: [], macAddress: [], serial: ['Core switch'] });

    expect(duplicateNotice([])).toBeUndefined();
    expect(duplicateNotice(['Core switch'])).toBe('Already on Core switch');
    expect(duplicateNotice(['Core switch', 'Edge router'])).toBe(
      'Already on Core switch, Edge router',
    );
  });
});
