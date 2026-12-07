import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '../lib/i18n/context';
import LanguageToggleButton from '../components/common/LanguageToggleButton';
import EditReservationModal from '../components/reservations/EditReservationModal';

const getPackages = vi.fn();
const getDepartures = vi.fn();
const getDepartureAccommodationOptions = vi.fn();
const getDeparturePassengers = vi.fn();
const getReservation = vi.fn();
const getReservationAccommodation = vi.fn();
const updateReservation = vi.fn();
const updateReservationAccommodation = vi.fn();
const deleteReservationAccommodation = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();

vi.mock('../components/ui/modal', () => ({
  Modal: ({ isOpen, children, title }: any) => isOpen ? <div role="dialog" aria-label={title}>{children}</div> : null,
}));

vi.mock('../api/packages', () => ({
  getPackages: (...args: any[]) => getPackages(...args),
}));

vi.mock('../api/departures', () => ({
  getDepartures: (...args: any[]) => getDepartures(...args),
  getDepartureAccommodationOptions: (...args: any[]) => getDepartureAccommodationOptions(...args),
  getDeparturePassengers: (...args: any[]) => getDeparturePassengers(...args),
}));

vi.mock('../api/reservations', () => ({
  getReservation: (...args: any[]) => getReservation(...args),
  getReservationAccommodation: (...args: any[]) => getReservationAccommodation(...args),
  updateReservation: (...args: any[]) => updateReservation(...args),
  updateReservationAccommodation: (...args: any[]) => updateReservationAccommodation(...args),
  deleteReservationAccommodation: (...args: any[]) => deleteReservationAccommodation(...args),
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({ success: toastSuccess, error: toastError }),
}));

vi.mock('../icons', async () => {
  const actual = await vi.importActual<typeof import('../icons')>('../icons');
  const stub = () => null;
  return { ...actual, ChevronDownIcon: stub };
});

const reservation = {
  id: 'reservation-1',
  customerName: 'Amina Hadžić',
  customerPhone: '+38761100001',
  departureId: 'departure-1',
  participants: 2,
  partySize: 2,
  totalAmount: 1780,
  status: 'confirmed',
  currency: 'BAM',
  options: {},
};

const departure = {
  id: 'departure-1',
  package_id: 'package-1',
  depart_at: '2027-06-10T08:00:00.000Z',
  return_at: '2027-06-17T18:00:00.000Z',
  booked: 2,
  capacity: 50,
  status: 'active',
};

const accommodationOptions = [
  {
    id: 'allocation-double',
    departureId: 'departure-1',
    hotelId: 'hotel-1',
    roomType: 'double',
    roomLabel: 'Double',
    departureRooms: 10,
    reservedRooms: 1,
    availableRooms: 9,
    capacityPerRoom: 2,
    availableGuestCapacity: 18,
    unitSellPrice: 790,
    unitNetPrice: 650,
    checkIn: '2027-06-10',
    checkOut: '2027-06-17',
    hotel: { id: 'hotel-1', name: 'Hotel Azure Antalya', destination: 'Antalya', stars: 5 },
  },
  {
    id: 'allocation-triple',
    departureId: 'departure-1',
    hotelId: 'hotel-1',
    roomType: 'triple',
    roomLabel: 'Triple',
    departureRooms: 5,
    reservedRooms: 0,
    availableRooms: 5,
    capacityPerRoom: 3,
    availableGuestCapacity: 15,
    unitSellPrice: 990,
    unitNetPrice: 820,
    checkIn: '2027-06-10',
    checkOut: '2027-06-17',
    hotel: { id: 'hotel-1', name: 'Hotel Azure Antalya', destination: 'Antalya', stars: 5 },
  },
];

describe('EditReservationModal accommodation flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.setItem("travline_lang", "bs");
    getPackages.mockResolvedValue({ data: [{ id: 'package-1', name: 'Antalya Summer 2027', destination: 'Antalya' }] });
    getDepartures.mockResolvedValue({ data: [departure] });
    getReservation.mockResolvedValue(reservation);
    getReservationAccommodation.mockResolvedValue([
      {
        id: 'requirement-1',
        reservationId: 'reservation-1',
        departureId: 'departure-1',
        hotelAllocationId: 'allocation-double',
        hotelId: 'hotel-1',
        roomType: 'double',
        roomLabel: 'Double',
        roomCount: 1,
        guestsExpected: 2,
        capacityPerRoom: 2,
        unitSellPrice: 790,
        unitNetPrice: 650,
        totalSellPrice: 790,
        notes: 'existing note',
        passengerIds: ['passenger-1', 'passenger-2'],
        hotel: { id: 'hotel-1', name: 'Hotel Azure Antalya' },
      },
    ]);
    getDepartureAccommodationOptions.mockResolvedValue({ departureId: 'departure-1', items: accommodationOptions });
    getDeparturePassengers.mockResolvedValue({
      manifest: [
        { id: 'row-1', passengerId: 'passenger-1', reservationId: 'reservation-1', fullName: 'Amina Hadžić' },
        { id: 'row-2', passengerId: 'passenger-2', reservationId: 'reservation-1', fullName: 'Emir Hadžić' },
      ],
    });
    updateReservation.mockResolvedValue(reservation);
    updateReservationAccommodation.mockResolvedValue([]);
    deleteReservationAccommodation.mockResolvedValue(undefined);
  });

  it('saves core and canonical accommodation through one atomic request', async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    render(<I18nProvider><EditReservationModal isOpen onClose={onClose} onSuccess={onSuccess} reservationId="reservation-1" /></I18nProvider>);

    expect(await screen.findByText('Smještaj')).toBeInTheDocument();
    await waitFor(() => expect(getDepartureAccommodationOptions).toHaveBeenCalledWith('departure-1', 'reservation-1'));

    await waitFor(() => expect(screen.getAllByRole('combobox').length).toBeGreaterThanOrEqual(3));
    const comboBoxes = screen.getAllByRole('combobox');
    const accommodationSelect = comboBoxes[comboBoxes.length - 1] as HTMLSelectElement;
    fireEvent.change(accommodationSelect, { target: { value: 'allocation-triple' } });
    fireEvent.click(screen.getByLabelText('Amina Hadžić'));
    fireEvent.click(screen.getByLabelText('Emir Hadžić'));
    fireEvent.click(screen.getByRole('button', { name: 'Spremi izmjene' }));

    await waitFor(() => expect(updateReservation).toHaveBeenCalledWith('reservation-1', expect.objectContaining({
      customerName: 'Amina Hadžić',
      partySize: 2,
      departureId: 'departure-1',
    })));
    expect(updateReservation).toHaveBeenCalledWith('reservation-1', expect.objectContaining({ accommodationRequirements: [
      {
        hotelAllocationId: 'allocation-triple',
        roomCount: 1,
        guestsExpected: 2,
        notes: 'existing note',
        passengerIds: ['passenger-1', 'passenger-2'],
      },
    ] }));
    expect(updateReservationAccommodation).not.toHaveBeenCalled();
    expect(deleteReservationAccommodation).not.toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledWith('Rezervacija ažurirana');
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps modal open and shows an error if accommodation persistence fails', async () => {
    updateReservation.mockRejectedValueOnce(new Error('Accommodation overbooked'));
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    render(<I18nProvider><EditReservationModal isOpen onClose={onClose} onSuccess={onSuccess} reservationId="reservation-1" /></I18nProvider>);

    await screen.findByText('Smještaj');
    await waitFor(() => expect(getDepartureAccommodationOptions).toHaveBeenCalledWith('departure-1', 'reservation-1'));
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBe(2));
    fireEvent.click(screen.getByRole('button', { name: 'Spremi izmjene' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Rezervacija nije mogla biti ažurirana. Pokušajte ponovo.'));
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('preserves accommodation history with an explicit cancellation intent in the same save', async () => {
    render(<I18nProvider><EditReservationModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} reservationId="reservation-1" /></I18nProvider>);
    await screen.findByText('Smještaj');
    await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(2));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'cancelled' } });
    fireEvent.click(screen.getByRole('button', { name: 'Spremi izmjene' }));
    await waitFor(() => expect(updateReservation).toHaveBeenCalledWith('reservation-1', expect.objectContaining({ status: 'cancelled', accommodationRequirements: null })));
    expect(updateReservationAccommodation).not.toHaveBeenCalled();
    expect(deleteReservationAccommodation).not.toHaveBeenCalled();
  });

  it('shows persisted purchased add-ons from the reservation snapshot when reopened', async () => {
    getReservation.mockResolvedValueOnce({
      ...reservation,
      options: {
        selected_addons: [
          {
            service_id: 'service-insurance',
            service_type: 'insurance',
            provider_name: 'Travel insurance',
            unit_price: 50,
            currency: 'BAM',
            quantity: 2,
            line_total: 100,
          },
        ],
        addons_total_at_booking: 100,
      },
    });

    render(<I18nProvider><EditReservationModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} reservationId="reservation-1" /></I18nProvider>);

    expect(await screen.findByText('Dodatne usluge')).toBeInTheDocument();
    expect(screen.getByText('Travel insurance')).toBeInTheDocument();
    expect(screen.getByText(/2 × 50,00\s*KM/)).toBeInTheDocument();
    expect(screen.getAllByText(/^100,00\s*KM$/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Dodatne usluge ukupno')).toBeInTheDocument();
  });
  it('uses the loaded EUR currency and English labels and preserves draft on live switching without reloading', async () => {
    localStorage.setItem('travline_lang', 'en');
    getReservation.mockResolvedValueOnce({ ...reservation, currency: 'EUR' });
    render(<I18nProvider><LanguageToggleButton /><EditReservationModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} reservationId="reservation-1" /></I18nProvider>);
    await screen.findByRole('dialog', { name: 'Edit reservation' });
    await screen.findByDisplayValue('Amina Hadžić');
    expect(screen.getByLabelText('Amount (EUR)')).toHaveValue(1780);
    expect(await screen.findByText('€790.00')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Changed draft' } });
    const reads = getReservation.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Bosnian' }));
    expect(screen.getByLabelText('Ime i prezime')).toHaveValue('Changed draft');
    expect(screen.getByLabelText('Iznos (EUR)')).toHaveValue(1780);
    expect(screen.getByText(/790,00\s*€/)).toBeInTheDocument();
    expect(getReservation).toHaveBeenCalledTimes(reads);
  });
  it('translates a stored accommodation read failure after language switching', async () => {
    localStorage.setItem('travline_lang', 'en');
    getDepartureAccommodationOptions.mockRejectedValue(new Error('INTERNAL_DIAGNOSTIC'));
    render(<I18nProvider><LanguageToggleButton /><EditReservationModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} reservationId="reservation-1" /></I18nProvider>);
    await screen.findByText('Departure accommodation could not be loaded.');
    expect(screen.queryByText('INTERNAL_DIAGNOSTIC')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Bosnian' }));
    expect(screen.getByText('Smještaj za polazak nije moguće učitati.')).toBeInTheDocument();
  });
  it('keeps quoted money locked and omits totalAmount from the update payload', async () => {
    localStorage.setItem('travline_lang', 'en');
    getReservation.mockResolvedValueOnce({ ...reservation, quotationId: 'quote-1', currency: 'EUR' });
    render(<I18nProvider><EditReservationModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} reservationId="reservation-1" /></I18nProvider>);
    const amount = await screen.findByDisplayValue('1780');
    expect(amount).toBeDisabled();
    await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateReservation).toHaveBeenCalledWith('reservation-1', expect.objectContaining({ totalAmount: undefined, partySize: 2, status: 'confirmed' })));
  });

});
