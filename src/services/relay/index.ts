import config from 'src/utils/config';
import RestClient from '../rest/RestClient';
import { NetworkType } from '../wallets/enums';
import { AverageTxFeesByNetwork } from '../wallets/interfaces';
import {
  Asset,
  Collection,
  UniqueDigitalAsset,
} from 'src/models/interfaces/RGBWallet';
import { Platform } from 'react-native';
import { TribeApp } from 'src/models/interfaces/TribeApp';
import { Storage, Keys } from 'src/storage';
import { Asset as ImageAsset } from 'react-native-image-picker';

const { HEXA_ID, RELAY } = config;
export default class Relay {
  public static getTestSats = async (address: string, amount: number) => {
    try {
      const res = await RestClient.post(`${RELAY}/btcfaucet/getcoins`, {
        HEXA_ID,
        address,
        amount,
        network: config.NETWORK_TYPE === NetworkType.TESTNET4 ? 'testnet4' : 'iris',
      });
      return res.data;
    } catch (error) {
      console.log(error);
      throw new Error(error);
    }
  };

  public static getPresetAssets = async (): Promise<{ status: true, results: [] }> => {
    try {
      const res = await RestClient.get(`${RELAY}/registry/featured`);
      return res.data;
    } catch (error) {
      console.log(error);
      throw new Error(error);
    }
  };

  public static getTestcoins = async (
    recipientAddress: string,
    network: any,
  ): Promise<{
    txid: any;
    funded: any;
  }> => {
    if (network === NetworkType.MAINNET) {
      throw new Error('Invalid network: failed to fund via testnet');
    }

    try {
      if (network === NetworkType.REGTEST || network === NetworkType.TESTNET4) {
        await this.getTestSats(recipientAddress, 1);
        return { funded: true, txid: '' };
      } else {
        const res = await RestClient.post(`${RELAY}testnetFaucet`, {
          recipientAddress,
        });
        const { txid, funded } = res.data;
        return {
          txid,
          funded,
        };
      }
    } catch (err) {
      if (err.response) {
        throw new Error(err.response.data.err);
      } else if (err.code) {
        throw new Error(err.code);
      }
    }
  };

  public static fetchFeeAndExchangeRates = async (): Promise<{
    exchangeRates: any;
    averageTxFees: AverageTxFeesByNetwork;
    serviceFee: {
      issuanceFee: {
        address: string;
        fee: number;
        includeTxFee: boolean;
      };
      collectionFee: {
        address: string;
        fee: number;
        includeTxFee: boolean;
      };
    };
  }> => {
    try {
      let res;
      try {
        res = await RestClient.post(`${RELAY}/utils/fetchFeeAndExchangeRates`, {
          HEXA_ID,
          network: config.NETWORK_TYPE.toString(),
        });
      } catch (err) {
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      const { exchangeRates, averageTxFees, serviceFee } = res.data || res.json;
      return {
        exchangeRates,
        averageTxFees,
        serviceFee,
      };
    } catch (err) {
      throw new Error('Failed fetch fee and exchange rates');
    }
  };

  public static getChallenge = async (
    appID: string,
    publicKey: string,
  ): Promise<{ challenge: string; expiresAt: string; publicId: string }> => {
    let res;
    try {
      res = await RestClient.post(`${RELAY}/app/challenge`, {
        appID,
        publicKey,
      });
    } catch (err) {
      console.log(err, err.response);
      if (err.response) {
        throw new Error(err.response.data.err);
      }
      if (err.code) {
        throw new Error(err.code);
      }
    }
    return res.data || res.json;
  };

  public static createNewApp = async (
    name = '',
    appID: string,
    publicId: string,
    publicKey: string,
    appType: string,
    network: string,
    fcmToken = '',
    signature: string,
    walletImage: ImageAsset | null,
  ): Promise<{ status: boolean; error?: string; app: TribeApp }> => {
    let res;
    try {
      const basePayload = {
        name: name || 'Satoshi’s Palette',
        appID,
        publicId,
        publicKey,
        appType,
        network,
        fcmToken,
        signature,
      };

      if (walletImage?.uri && walletImage?.fileName && walletImage?.type) {
        const formData = new FormData();
        formData.append('file', {
          uri: walletImage.uri,
          name: walletImage.fileName,
          type: walletImage.type,
        });
        Object.entries(basePayload).forEach(([key, value]) => {
          formData.append(key, value);
        });
        res = await RestClient.post(`${RELAY}/app/new`, formData, {
          'Content-Type': 'multipart/form-data',
        });
      } else {
        res = await RestClient.post(`${RELAY}/app/new`, basePayload);
      }
    } catch (err) {
      console.log(err, err.response.data);
      if (err.response) {
        throw new Error(err.response.data.err);
      }
      if (err.code) {
        throw new Error(err.code);
      }
    }
    return res.data || res.json;
  };

  public static updateApp = async (
    appID: string,
    name: string,
    walletImage: ImageAsset | null,
    authToken: string,
  ): Promise<{ updated: boolean; error?: string; imageUrl: string }> => {
    let res;
    try {
      const formData = new FormData();
      formData.append('name', name);
      formData.append('appID', appID);
      if (walletImage) {
        const extension = walletImage.type?.split('/')[1] || 'jpg';
        const fileName = `wallet_${Date.now()}.${extension}`;
        formData.append('file', {
          uri: walletImage.uri,
          name: fileName,
          type: walletImage.type || 'image/jpeg',
        } as any);
      }
      res = await RestClient.put(`${RELAY}/app/update`, formData, {
        'Content-Type': 'multipart/form-data',
        Authorization: `Bearer ${authToken}`,
      });
    } catch (err) {
      throw err;
    }
    return res.data || res.json;
  };

  public static removeWalletPicture = async (
    authToken: string,
    appID: string,
  ): Promise<{ success: boolean }> => {
    let res;
    try {
      res = await RestClient.delete(
        `${RELAY}/app/removeWalletPicture`,
        { appID },
        { Authorization: `Bearer ${authToken}` },
      );
    } catch (err: any) {
      if (err.response) {
        throw new Error(err.response.data.err || 'Request failed');
      }
      if (err.code) {
        throw new Error(err.code);
      }
      throw err;
    }
    return res.data || res.json;
  };

  public static syncFcmToken = async (
    authToken: string,
    fcmToken: string,
  ): Promise<{ updated: boolean }> => {
    let res;
    try {
      res = await RestClient.post(
        `${RELAY}/app/syncfcm`,
        { fcmToken },
        { Authorization: `Bearer ${authToken}` },
      );
    } catch (err) {
      if (err.response) {
        throw new Error(err.response.data.err);
      }
      if (err.code) {
        throw new Error(err.code);
      }
    }
    return res.data || res.json;
  };

  public static createSupportedNode = async (): Promise<{}> => {
    try {
      let res;
      try {
        res = await RestClient.post(`${RELAY}/supported/new`, {});
      } catch (err) {
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      return res.data || res.json;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static getNodeById = async (
    nodeId: string,
    authToken: string,
  ): Promise<{}> => {
    try {
      let res;
      try {
        res = await RestClient.get(`${RELAY}/supported/node/${nodeId}`, {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        });
      } catch (err) {
        if (err.response) {
          console.error('Response status:', err.response.status);
          console.error('Response body:', err.response.data);
          throw new Error(
            err.response.data.err || 'Server responded with an error',
          );
        }
        if (err.code) {
          throw new Error(err.code);
        }
        throw err;
      }
      return res.data || res.json;
    } catch (err) {
      throw new Error(err);
    }
  };
  public static startNodeById = async (
    nodeId: string,
    authToken: string,
  ): Promise<{}> => {
    try {
      let res;
      try {
        res = await RestClient.get(`${RELAY}/supported/node/${nodeId}/start`, {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        });
      } catch (err) {
        if (err.response) {
          throw new Error(
            err.response.data.err || 'Server responded with an error',
          );
        }
        if (err.code) {
          throw new Error(err.code);
        }
        throw err;
      }
      return res.data || res.json;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static saveNodeMnemonic = async (
    nodeId: string,
    authToken: string,
  ): Promise<{
    status: string;
    mnemonic?: string;
    peerUrl?: string;
  } | null> => {
    try {
      const node: any = await Relay.getNodeById(nodeId, authToken);
      const status = node?.node?.status || node?.nodeInfo?.data?.status;
      const fetchedMnemonic = node?.node?.mnemonic;
      const peerDNS = node?.node?.peerDNS;
      const peerPort = node?.node?.peerPort;
      const peerUrl = `${peerDNS}:${peerPort}`;
      return { status, mnemonic: fetchedMnemonic, peerUrl };
    } catch (err) {
      console.error('Error fetching node status:', err);
      return null;
    }
  };

  public static getAssetIssuanceFee = async (): Promise<{
    address: string;
    fee: number;
    includeTxFee: boolean;
  }> => {
    try {
      const serviceFee = Storage.get(Keys.SERVICE_FEE);
      if (serviceFee) {
        return JSON.parse(serviceFee as string).issuanceFee as {
          address: string;
          fee: number;
          includeTxFee: boolean;
        };
      }
      let res;
      try {
        res = await RestClient.get(`${RELAY}/servicefee`, {
          'Content-Type': 'application/json',
          network: config.NETWORK_TYPE.toString(),
        });
      } catch (err) {
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      return res.data.issuanceFee as {
        address: string;
        fee: number;
        includeTxFee: boolean;
      };
    } catch (err) {
      throw new Error(err);
    }
  };

  public static getAsset = async (
    assetId: string,
  ): Promise<{
    asset: Asset;
    status: boolean;
  }> => {
    try {
      const res = await RestClient.get(`${RELAY}/registry/asset/${assetId}`);
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static enrollAsset = async (
    appID: string,
    asset: Asset,
    authToken: string,
  ): Promise<{ status: boolean }> => {
    try {
      let res;
      try {
        const formData = new FormData();
        formData.append('appID', appID);
        formData.append('network', config.NETWORK_TYPE.toString());
        formData.append('asset', JSON.stringify(asset));
        if (asset?.media) {
          formData.append('media', {
            uri: Platform.select({
              android: `file://${asset.media.filePath}`,
              ios: asset.media.filePath,
            }),
            name: `${Math.random()
              .toString(36)
              .substring(2, 11)}_${asset.media.filePath.split('/').pop()}`,
            type: asset.media.mime,
          });
        } else if (asset?.token?.media) {
          formData.append('media', {
            uri: Platform.select({
              android: `file://${asset.token.media.filePath}`,
              ios: asset.token.media.filePath,
            }),
            name: `${Math.random()
              .toString(36)
              .substring(2, 11)}_${asset.token.media.filePath
              .split('/')
              .pop()}`,
            type: asset.token.media.mime,
          });
        }
        if (asset?.token?.attachments) {
          asset.token.attachments.forEach(attachment => {
            formData.append('attachments', {
              uri: Platform.select({
                android: `file://${attachment.filePath}`,
                ios: attachment.filePath,
              }),
              name: `${Math.random()
                .toString(36)
                .substring(2, 11)}_${attachment.filePath.split('/').pop()}`,
              type: attachment.mime,
            });
          });
        }
        res = await RestClient.post(`${RELAY}/registry/enroll`, formData, {
          'Content-Type': 'multipart/form-data',
          Authorization: `Bearer ${authToken}`,
        });
      } catch (err) {
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      return res.data || res.json;
    } catch (err) {
      const errMsg =
        err?.response?.data?.err ||
        err?.code ||
        err?.message ||
        'Asset registration failed';
      throw new Error(errMsg);
    }
  };

  public static registerCollection = async (
    appID: string,
    collection: Collection,
    authToken: string,
  ): Promise<{ created: boolean }> => {
    try {
      let res;
      try {
        const formData = new FormData();
        formData.append('appID', appID);
        formData.append('network', config.NETWORK_TYPE.toString());
        formData.append('assetId', collection.assetId);
        formData.append('itemsCount', collection.itemsCount);
        formData.append('isFixedSupply', collection.isFixedSupply);
        formData.append('slug', collection.slug);
        formData.append('_id', collection._id);
        formData.append('asset', JSON.stringify(collection));
        if (collection?.token?.media) {
          formData.append('media', {
            uri: Platform.select({
              android: `file://${collection.token.media.filePath}`,
              ios: collection.token.media.filePath,
            }),
            name: `${Math.random()
              .toString(36)
              .substring(2, 11)}_${collection.token.media.filePath
              .split('/')
              .pop()}`,
            type: collection.token.media.mime,
          });
        }
        if (collection?.token?.attachments) {
          collection.token.attachments.forEach(attachment => {
            formData.append('attachments', {
              uri: Platform.select({
                android: `file://${attachment.filePath}`,
                ios: attachment.filePath,
              }),
              name: `${Math.random()
                .toString(36)
                .substring(2, 11)}_${attachment.filePath.split('/').pop()}`,
              type: attachment.mime,
            });
          });
        }
        res = await RestClient.post(`${RELAY}/collections/create`, formData, {
          'Content-Type': 'multipart/form-data',
          Authorization: `Bearer ${authToken}`,
        });
      } catch (err) {
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      return res.data || res.json;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static mintCollectionItem = async (
    collectionId: string,
    item: UniqueDigitalAsset,
    appID: string,
    authToken: string,
  ): Promise<{ status: boolean }> => {
    try {
      const formData = new FormData();
      formData.append('appID', appID);
      formData.append('network', config.NETWORK_TYPE.toString());
      formData.append('assetId', item.assetId);
      formData.append('collectionId', collectionId);
      formData.append('item', JSON.stringify(item));
      if (item?.token?.media) {
        formData.append('media', {
          uri: Platform.select({
            android: `file://${item.token.media.filePath}`,
            ios: item.token.media.filePath,
          }),
          name: `${Math.random()
            .toString(36)
            .substring(2, 11)}_${item.token.media.filePath
            .split('/')
            .pop()}`,
          type: item.token.media.mime,
        });
      }
      if (item?.token?.attachments) {
        item.token.attachments.forEach(attachment => {
          formData.append('attachments', {
            uri: Platform.select({
              android: `file://${attachment.filePath}`,
              ios: attachment.filePath,
            }),
            name: `${Math.random()
              .toString(36)
              .substring(2, 11)}_${attachment.filePath.split('/').pop()}`,
            type: attachment.mime,
          });
        });
      }
      const res = await RestClient.post(
        `${RELAY}/collections/additem`,
        formData,
        {
          'Content-Type': 'multipart/form-data',
          Authorization: `Bearer ${authToken}`,
        },
      );
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static getCollectionDetails = async (
    collectionId: string,
  ): Promise<{
    collection: Collection;
    status: boolean;
  }> => {
    try {
      const res = await RestClient.get(`${RELAY}/collections/${collectionId}`);
      return res.data;
    }
    catch (err) {
      throw new Error(err);
    }
  };

  public static registerAsset = async (
    appID: string,
    asset: Collection,
    authToken: string,
  ): Promise<{ status: boolean }> => {
    try {
      let res;
      try {
        const formData = new FormData();
        formData.append('appID', appID);
        formData.append('network', config.NETWORK_TYPE.toString());
        formData.append('asset', JSON.stringify(asset));
        if (asset?.media) {
          formData.append('media', {
            uri: Platform.select({
              android: `file://${asset.media.filePath}`,
              ios: asset.media.filePath,
            }),
            name: `${Math.random()
              .toString(36)
              .substring(2, 11)}_${asset.media.filePath.split('/').pop()}`,
            type: asset.media.mime,
          });
        } else if (asset?.token?.media) {
          formData.append('media', {
            uri: Platform.select({
              android: `file://${asset.token.media.filePath}`,
              ios: asset.token.media.filePath,
            }),
            name: `${Math.random()
              .toString(36)
              .substring(2, 11)}_${asset.token.media.filePath
              .split('/')
              .pop()}`,
            type: asset.token.media.mime,
          });
        }
        if (asset?.token?.attachments) {
          asset.token.attachments.forEach(attachment => {
            formData.append('attachments', {
              uri: Platform.select({
                android: `file://${attachment.filePath}`,
                ios: attachment.filePath,
              }),
              name: `${Math.random()
                .toString(36)
                .substring(2, 11)}_${attachment.filePath.split('/').pop()}`,
              type: attachment.mime,
            });
          });
        }
        res = await RestClient.post(`${RELAY}/registry/insert`, formData, {
          'Content-Type': 'multipart/form-data',
          Authorization: `Bearer ${authToken}`,
        });
      } catch (err) {
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      return res.data || res.json;
    } catch (err) {
      console.log('err', err);
      const errMsg =
        err?.response?.data?.err ||
        err?.code ||
        err?.message ||
        'Asset registration failed';
      return { status: false };
    }
  };

  public static verifyIssuer = async (
    appID: string,
    assetId: string,
    issuer: {
      type: string;
      id: string;
      name: string;
      username: string;
      link: string;
    },
  ): Promise<{ status: boolean }> => {
    try {
      let res;
      try {
        res = await RestClient.post(`${RELAY}/registry/verifyissuer`, {
          appID,
          assetId,
          issuer,
        });
      } catch (err) {
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      return res.data || res.json;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static getAssetsVerificationStatus = async (
    assetIds: string[],
  ): Promise<{
    status: boolean;
    records?: {
      assetId: string;
      issuer: {
        verified: boolean;
        verifiedBy: {
          type: string;
          name: string;
          id: string;
          username: string;
          link: string;
        }[];
      };
      iconUrl?: string;
    }[];
    error?: string;
  }> => {
    try {
      let res;
      try {
        res = await RestClient.post(`${RELAY}/registry/getverificationstatus`, {
          assetIds,
        });
      } catch (err) {
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      return res.data || res.json;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static registerIssuerDomain = async (
    appId: string,
    assetId: string,
    domain: string,
  ): Promise<{
    record: string;
    recordType: string;
    error: string;
    status: boolean;
  }> => {
    try {
      const res = await RestClient.post(`${RELAY}/registry/registerDomain/`, {
        appId,
        assetId,
        domain,
      });
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static verifyIssuerDomain = async (
    appId: string,
    assetId: string,
  ): Promise<{
    asset: Asset;
    error: string;
    status: boolean;
  }> => {
    try {
      const res = await RestClient.post(`${RELAY}/registry/verifyDomain/`, {
        appId,
        assetId,
      });
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static rgbFileBackup = async (
    filePath: string,
    appID: string,
    fingerprint: string,
  ): Promise<{ uploaded: boolean }> => {
    try {
      let res;
      try {
        const formData = new FormData();
        formData.append('appID', appID);
        formData.append('fingerprint', fingerprint);
        formData.append('file', {
          uri: filePath,
          name: filePath.split('/').pop(),
          type: 'application/zip',
        });
        res = await RestClient.post(`${RELAY}/backup/rgbbackup`, formData, {
          'Content-Type': 'multipart/form-data',
        });
      } catch (err) {
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      return res.data || res.json;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static getBackup = async (
    appID: string,
  ): Promise<{
    error?: string;
    node?: {
      mnemonic: string;
      hash: string;
      isAllocated: boolean;
      _id: string;
      nodeId: string;
      invoke_url: string;
      status: string;
      initialized: boolean;
      name: string;
      network: string;
      port: number;
      peerDNS: string;
      peerPort: number;
    };
    nodeInfo?: {};
    token?: string;
    apiUrl?: string;
    peerDNS?: string;
    file?: string;
    app?: {
      name: string;
      appID: string;
      publicId: string;
      appType: string;
      network: string;
      authToken: string;
      imageUrl: string;
      roomsObject?: string;
      settingsObject?: string;
      tnxMetaObject?: Object;
      invoicesObject?: string;
    };
  }> => {
    try {
      let res;
      try {
        res = await RestClient.post(`${RELAY}/backup/getbackup`, {
          appID,
        });
      } catch (err) {
        if (
          err.response?.status === 404 &&
          err.response.data?.err === 'No backup found'
        ) {
          return { error: 'No backup found' };
        }
        if (err.response) {
          throw new Error(err.response.data.err);
        }
        if (err.code) {
          throw new Error(err.code);
        }
      }
      return res.data || res.json;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static registryAssetSearch = async (
    query: string,
  ): Promise<{
    asset: Asset;
    error: string;
    status: boolean;
  }> => {
    try {
      const res = await RestClient.post(`${RELAY}/registry/search`, {
        query,
      });
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static lookupAsset = async (
    assetId: string,
  ): Promise<{
    asset: Asset;
    error: string;
    status: boolean;
  }> => {
    try {
      const res = await RestClient.get(`${RELAY}/registry/lookup/${assetId}`);
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static getWalletProfiles = async (
    contactKeys: string[],
  ): Promise<{
    results: {
      contactKey: string;
      appID: string;
      name: string;
      imageUrl: string;
    }[];
    error: string;
    status: boolean;
  }> => {
    try {
      const res = await RestClient.post(`${RELAY}/app/getWalletProfiles`, {
        contactKeys,
      });
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static getPeerMessages = async (
    contactKey: string,
    from: number,
  ): Promise<{
    messages: {
      message: string;
      timestamp: number;
      blockNumber: number;
    }[];
    error: string;
    status: boolean;
  }> => {
    try {
      const res = await RestClient.get(
        `${RELAY}/chat/getmessages?publicKey=${contactKey}&from=${from}`,
      );
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static uploadFile = async (
    file: ImageAsset,
    authToken: string,
  ): Promise<{
    fileUrl: string;
    error: string;
  }> => {
    try {
      const formData = new FormData();
      formData.append('file', {
        uri: file.uri,
        name: file.fileName,
        type: file.type,
      });
      const res = await RestClient.post(`${RELAY}/chat/uploadfile`, formData, {
        'Content-Type': 'multipart/form-data',
        Authorization: `Bearer ${authToken}`,
      });
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static isEligibleForCampaign = async (
    authToken: string,
    campaignId: string,
  ): Promise<{ status: boolean; message: string }> => {
    try {
      const res = await RestClient.post(
        `${RELAY}/campaign/isEligible`,
        {
          campaignId,
        },
        {
          Authorization: `Bearer ${authToken}`,
        },
      );
      return res.data;
    } catch (error) {
      console.log(error);
      throw new Error(error);
    }
  };

  public static claimCampaign = async (
    authToken: string,
    campaignId: string,
    invoice: string,
  ): Promise<{ status: boolean }> => {
    try {
      const res = await RestClient.post(
        `${RELAY}/campaign/claim`,
        {
          campaignId,
          invoice,
        },
        {
          Authorization: `Bearer ${authToken}`,
        },
      );
      return res.data;
    } catch (error) {
      console.log(error);
      throw new Error(error);
    }
  };

  public static getRampUrl = async (
    userAddress: string,
    appID: string,
    publicKey: string,
  ): Promise<{
    url: string;
    signature: string;
    timestamp: number;
    queryString: string;
    error: string;
    status: boolean;
  }> => {
    try {
      const res = await RestClient.get(
        `${RELAY}/ramp/getRampUrl?appID=${appID}&publicKey=${publicKey}&userAddress=${userAddress}`,
      );
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static createAppImageBackup = async (
    authToken: string,
    roomsObject: Object,
    settingsObject: string,
    tnxMetaObject: Object,
    invoicesObject?: string,
  ) => {
    try {
      const res = await RestClient.post(
        `${RELAY}/backup/appImageBackup`,
        {
          roomsObject,
          settingsObject,
          tnxMetaObject,
          ...(typeof invoicesObject === 'string' && invoicesObject.length > 0
            ? { invoicesObject }
            : {}),
        },
        {
          Authorization: `Bearer ${authToken}`,
        },
      );
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static getAppImage = async (appID: string) => {
    try {
      const res = await RestClient.post(`${RELAY}/backup/getAppImage`, {
        appID,
      });
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };

  public static getAppUpdateVersion = async () => {
    try {
      const res = await RestClient.get(`${RELAY}/appUpdate/appUpdateVersion`);
      return res.data;
    } catch (err) {
      throw new Error(err);
    }
  };
}
